#!/usr/bin/env python3
"""Exercise an InkRill 0.2.x upgrade and rollback using two unpacked binaries."""

import argparse
import http.cookiejar
import json
import os
import secrets
import shutil
import signal
import socket
import subprocess
import tempfile
import time
import zipfile
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import unquote, urlencode
from urllib.request import HTTPCookieProcessor, ProxyHandler, Request, build_opener

HOST = "127.0.0.1"
PAGE = {"title": "财务手册", "slug": "manual"}
DRAFT = "初稿"
FINAL = "申请报销流程"


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


class Site:
    def __init__(self, port):
        self.base = f"http://{HOST}:{port}"
        self.cookies = http.cookiejar.CookieJar()
        self.client = build_opener(ProxyHandler({}), HTTPCookieProcessor(self.cookies))

    def request(self, path, method="GET", data=None, raw=False, headers=None):
        req = Request(self.base + path, method=method, headers=headers or {})
        for cookie in self.cookies:
            if cookie.name == "leafwiki_csrf":
                req.add_header("X-CSRF-Token", unquote(cookie.value))
        if isinstance(data, dict):
            data = json.dumps(data).encode()
            req.add_header("Content-Type", "application/json")
        with self.client.open(req, data, timeout=30) as response:
            body = response.read()
        return body if raw or not body else json.loads(body)

    def save(self, path, content):
        version = self.request(path)["version"]
        self.request(path, "PUT", dict(PAGE, version=version, content=content))

    def upload(self, path, name, content):
        boundary = secrets.token_hex(20)
        body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; '
                f'filename="{name}"\r\nContent-Type: text/plain\r\n\r\n'
                f'{content}\r\n--{boundary}--\r\n').encode()
        self.request(path + "/assets", "POST", body,
                     headers={"Content-Type": "multipart/form-data; boundary=" + boundary})

    def verify(self, path, content, name, payload):
        page = self.request(path)
        check(page["content"] == content, "Live body changed")
        check(self.request(f"/assets/{page['id']}/{name}", raw=True) == payload, "Live asset changed")
        latest = self.request(path + "/revisions/latest")
        revision = path + "/revisions/" + latest["id"]
        check(self.request(revision)["content"] == content, "Revision body differs from live body")
        check(self.request(revision + "/assets/" + name, raw=True) == payload, "Revision asset changed")
        return latest

    def backup(self, target, expected_format):
        path = "/api/admin/snapshot"

        def ids():
            return {s["id"] for s in self.request(path)["snapshots"] or []}

        before = ids()
        self.request(path, "POST")
        deadline = time.monotonic() + 60
        while True:
            created = ids() - before
            if created:
                break
            check(time.monotonic() < deadline, "Snapshot timed out")
            time.sleep(0.2)
        target.write_bytes(self.request(f"{path}/{created.pop()}/download", raw=True))
        with zipfile.ZipFile(target) as archive:
            meta = json.loads(archive.read("backup-meta.json"))
            check(meta.get("format", 1) == expected_format, "Unexpected ZIP format")
            check(archive.testzip() is None, "Corrupt ZIP")


@contextmanager
def serve(binary, data, env):
    data.mkdir(exist_ok=True)
    with socket.socket() as sock:
        sock.bind((HOST, 0))
        port = sock.getsockname()[1]
    args = [str(binary), "--host", HOST, "--port", str(port), "--data-dir", str(data),
            "--allow-insecure=true", "--enable-revision=true",
            "--revision-coalesce-window=0", "--snapshot-interval=0"]
    flags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    with subprocess.Popen(args, env=env, cwd=data.parent, creationflags=flags,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as proc:
        try:
            site = Site(port)
            deadline = time.monotonic() + 60
            while True:
                check(proc.poll() is None, "Server exited during startup")
                try:
                    site.request("/api/config")
                    break
                except OSError:
                    check(time.monotonic() < deadline, "Server startup timed out")
                    time.sleep(0.2)
            site.request("/api/auth/login", "POST",
                         {"identifier": "admin", "password": env["LEAFWIKI_ADMIN_PASSWORD"]})
            yield site
        finally:
            if proc.poll() is None:
                try:
                    if os.name == "nt":
                        proc.send_signal(signal.CTRL_BREAK_EVENT)
                    else:
                        proc.terminate()
                    proc.wait(timeout=30)
                except (OSError, subprocess.TimeoutExpired):
                    proc.kill()
                    proc.wait()


def run(previous, candidate, root):
    env = {k: v for k, v in os.environ.items() if k.upper() in
           {"PATH", "SYSTEMROOT", "WINDIR", "TMP", "TEMP", "TMPDIR"}}
    env.update(HOME=str(root), USERPROFILE=str(root),
               LEAFWIKI_JWT_SECRET=secrets.token_hex(32),
               LEAFWIKI_ADMIN_PASSWORD=secrets.token_urlsafe(24))
    old, live, clean = root / "old", root / "live", root / "clean"
    legacy, current = root / "legacy.zip", root / "current.zip"

    def restore(data, archive):
        data.mkdir(exist_ok=True)
        subprocess.run([str(candidate), "--data-dir", str(data), "restore-snapshot", str(archive)],
                       env=env, cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                       check=True, timeout=90)

    with serve(previous, old, env) as site:
        page = site.request("/api/pages", "POST", dict(PAGE, kind="page", parentId=None))
        path = "/api/pages/" + page["id"]
        site.upload(path, "a.txt", "draft")
        site.save(path, DRAFT)
        first = site.verify(path, DRAFT, "a.txt", b"draft")
        site.request(path + "/assets/a.txt", "DELETE")
        site.upload(path, "b.txt", "final")
        site.save(path, FINAL)
        original = site.verify(path, FINAL, "b.txt", b"final")
        site.backup(legacy, 1)
    print("PASS previous release and legacy snapshot", flush=True)

    # Leave the complete stopped site untouched for rollback.
    shutil.copytree(old, live)
    with serve(candidate, live, env) as site:
        latest = site.verify(path, FINAL, "b.txt", b"final")
        check(latest["id"] == original["id"], "Upgrade replaced a revision")
        deadline = time.monotonic() + 60
        while site.request("/api/search/status")["active"]:
            check(time.monotonic() < deadline, "Index rebuild timed out")
            time.sleep(0.2)
        result = site.request("/api/search?" + urlencode({"q": "报销"}))
        check(any(item["page_id"] == page["id"] for item in result["items"] or []), "Missing search hit")
        site.request(path + "/revisions/" + first["id"] + "/restore", "POST", {
            "version": site.request(path)["version"], "latestRevisionId": latest["id"],
            "assetManifestHash": latest["assetManifestHash"],
        })
        site.verify(path, DRAFT, "a.txt", b"draft")
        site.save(path, DRAFT + " edited")
        edited = site.verify(path, DRAFT + " edited", "a.txt", b"draft")
    print("PASS upgrade, search, revision restore and save", flush=True)

    restore(live, legacy)
    with serve(candidate, live, env) as site:
        site.verify(path, FINAL, "b.txt", b"final")
        ids = {r["id"] for r in site.request(path + "/revisions")["revisions"]}
        check(edited["id"] in ids, "Legacy restore discarded retained history")
        site.save(path, FINAL + " edited")
        saved = site.verify(path, FINAL + " edited", "b.txt", b"final")
        site.backup(current, 2)
    print("PASS in-place legacy restore, save and format 2 snapshot", flush=True)

    restore(clean, current)
    with serve(candidate, clean, env) as site:
        latest = site.verify(path, FINAL + " edited", "b.txt", b"final")
        check(latest["id"] == saved["id"], "Format 2 restore replaced a revision")
        asset = path + "/revisions/" + first["id"] + "/assets/a.txt"
        check(site.request(asset, raw=True) == b"draft", "Missing historical asset")
    print("PASS format 2 restore into a clean site", flush=True)

    with serve(previous, old, env) as site:
        latest = site.verify(path, FINAL, "b.txt", b"final")
        check(latest["id"] == original["id"], "Rollback lost the previous revision")
        site.save(path, FINAL + " rolled back")
        site.verify(path, FINAL + " rolled back", "b.txt", b"final")
    print("PASS full-directory rollback and save", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("previous", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="inkrill-smoke-") as directory:
        run(args.previous.resolve(strict=True), args.candidate.resolve(strict=True),
            Path(directory).resolve())
