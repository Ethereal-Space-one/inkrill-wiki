#!/usr/bin/env python3
"""Exercise InkRill upgrade, snapshot restore and rollback using two unpacked binaries."""

import argparse
import copy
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
from urllib.error import HTTPError
from urllib.parse import unquote, urlencode
from urllib.request import HTTPCookieProcessor, ProxyHandler, Request, build_opener

HOST = "127.0.0.1"
PAGE = {"title": "财务手册", "slug": "manual"}
DRAFT = "初稿"
FINAL = "申请报销流程\n\n|项目|金额|\n|---|---|\n|差旅|100|\n\n$$\nx=1\n$$"
PROPERTIES = {"owner": "Alice", "status": "open", "review_date": "2027-01-04"}


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


class Site:
    def __init__(self, port):
        self.port = port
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
        self.request(path, "PUT", dict(PAGE, version=version, content=content,
                                       tags=["manual"], properties=PROPERTIES))

    def revisions(self, path):
        return [r["id"] for r in self.request(path + "/revisions")["revisions"]]

    def verify_access(self, accounts, path):
        actual = {u["id"]: u["role"] for u in self.request("/api/users")}
        for role, (user_id, credentials) in accounts.items():
            check(actual.get(user_id) == role, f"Lost {role} account or role")
            user = Site(self.port)
            user.request("/api/auth/login", "POST", credentials)
            page = user.request(path)
            if role == "viewer":
                try:
                    user.save(path, "forbidden edit")
                except HTTPError as exc:
                    check(exc.code == 403, "Unexpected viewer error")
                else:
                    raise RuntimeError("Viewer was able to edit")
                check(self.request(path)["version"] == page["version"], "Viewer changed document")

    def trash(self):
        return {item["id"]: item["pageId"] for item in self.request("/api/trash")["items"] or []}

    def delete_sample(self, slug):
        page = self.request("/api/pages", "POST", dict(title=slug, slug=slug, kind="page", parentId=None))
        path = "/api/pages/" + page["id"]
        token = self.request(path + "/delete-preview")["token"]
        params = {"recursive": "true", "version": self.request(path)["version"], "subtreeToken": token}
        self.request(path + "?" + urlencode(params), "DELETE")
        check(page["id"] in self.trash().values(), "Deleted page missing from trash")

    def verify_search(self, page_id):
        deadline = time.monotonic() + 60
        while self.request("/api/search/status")["active"]:
            check(time.monotonic() < deadline, "Index rebuild timed out")
            time.sleep(0.2)
        result = self.request("/api/search?" + urlencode({"q": "报销"}))
        check(any(item["page_id"] == page_id for item in result["items"] or []), "Missing search hit")

    def upload(self, path, name, content):
        boundary = secrets.token_hex(20)
        body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; '
                f'filename="{name}"\r\nContent-Type: text/plain\r\n\r\n'
                f'{content}\r\n--{boundary}--\r\n').encode()
        self.request(path + "/assets", "POST", body,
                     headers={"Content-Type": "multipart/form-data; boundary=" + boundary})

    def verify(self, path, content, name, payload):
        page = self.request(path)
        check(path == "/api/pages/" + page["id"], "Page ID changed")
        check(page["tags"] == ["manual"] and page["properties"] == PROPERTIES, "Metadata changed")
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
        snapshot_id = created.pop()
        target.write_bytes(self.request(f"{path}/{snapshot_id}/download", raw=True))
        with zipfile.ZipFile(target) as archive:
            meta = json.loads(archive.read("backup-meta.json"))
            check(meta.get("format", 1) == expected_format, "Unexpected ZIP format")
            check(archive.testzip() is None, "Corrupt ZIP")
        return snapshot_id

    def restore_online(self, *, archive=None, snapshot_id=None):
        old_cookies = list(self.cookies)
        base = "/api/admin/restore"
        if archive is not None:
            boundary = secrets.token_hex(20)
            body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; '
                    'filename="snapshot.zip"\r\nContent-Type: application/zip\r\n\r\n').encode()
            body += archive.read_bytes() + f'\r\n--{boundary}--\r\n'.encode()
            accepted = self.request(base + "/upload", "POST", body,
                                    headers={"Content-Type": "multipart/form-data; boundary=" + boundary})
        else:
            accepted = self.request(base + "/" + snapshot_id, "POST")
        # Restoring invalidates the signed-in browser. Track the accepted job
        # independently, then check that the original session has indeed ended.
        progress = Site(self.port)
        deadline = time.monotonic() + 90
        while True:
            status = progress.request(base + "/progress",
                                      headers={"X-InkRill-Restore-Token": accepted["statusToken"]})
            check(not status.get("error") and not status.get("needsIntervention"), "Live restore failed")
            if status["done"]:
                break
            check(time.monotonic() < deadline, "Live restore timed out")
            time.sleep(0.2)
        self.verify_signed_out(old_cookies)

    def verify_signed_out(self, old_cookies):
        names = {c.name for c in old_cookies if c.value and not c.is_expired()}
        check({"leafwiki_at", "leafwiki_rt"} <= names, "Missing session cookies before invalidation")
        # Use independent cookie jars so a failed access check cannot clear
        # the refresh cookie before we test it on the restored instance.
        for method, path, expected in (("GET", "/api/users", 401),
                                       ("POST", "/api/auth/refresh-token", 422)):
            browser = Site(self.port)
            for cookie in old_cookies:
                browser.cookies.set_cookie(copy.copy(cookie))
            try:
                browser.request(path, method)
            except HTTPError as exc:
                exc.close()
                check(exc.code == expected, f"Unexpected response to stale session at {path}: {exc.code}")
            else:
                raise RuntimeError(f"Stale session still accepted at {path}")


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


def run(previous, candidate, root, snapshot_format):
    env = {k: v for k, v in os.environ.items() if k.upper() in
           {"PATH", "SYSTEMROOT", "WINDIR", "TMP", "TEMP", "TMPDIR"}}
    env.update(HOME=str(root), USERPROFILE=str(root),
               LEAFWIKI_JWT_SECRET=secrets.token_hex(32),
               LEAFWIKI_ADMIN_PASSWORD=secrets.token_urlsafe(24))
    old, live = root / "old", root / "live"
    legacy, current = root / "legacy.zip", root / "current.zip"

    def restore(data, archive):
        data.mkdir(exist_ok=True)
        subprocess.run([str(candidate), "--data-dir", str(data), "restore-snapshot", str(archive)],
                       env=env, cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                       check=True, timeout=90)

    accounts = {}
    with serve(previous, old, env) as site:
        for role in ("editor", "viewer"):
            username = "smoke" + role
            password = secrets.token_urlsafe(24)
            user = site.request("/api/users", "POST", dict(
                username=username, email=username + "@example.org", role=role, password=password))
            accounts[role] = (user["id"], {"identifier": username, "password": password})

        page = site.request("/api/pages", "POST", dict(PAGE, kind="page", parentId=None))
        path = "/api/pages/" + page["id"]
        site.upload(path, "a.txt", "draft")
        site.save(path, DRAFT)
        first = site.verify(path, DRAFT, "a.txt", b"draft")
        historical_asset = path + "/revisions/" + first["id"] + "/assets/a.txt"
        site.request(path + "/assets/a.txt", "DELETE")
        site.upload(path, "b.txt", "final")
        site.save(path, FINAL)
        site.verify(path, FINAL, "b.txt", b"final")
        original = site.revisions(path)
        original_trash = {}
        if snapshot_format == 2:
            site.delete_sample("old-trash")
            original_trash = site.trash()
        previous_id = site.backup(legacy, snapshot_format)
        previous_cookies = list(site.cookies)
    print(f"PASS previous release and format {snapshot_format} snapshot", flush=True)

    def verify_original(site):
        latest = site.verify(path, FINAL, "b.txt", b"final")
        check(site.revisions(path) == original, "Original history changed")
        check(site.request(historical_asset, raw=True) == b"draft", "Missing historical asset")
        site.verify_access(accounts, path)
        if snapshot_format == 2:
            check(site.trash() == original_trash, "Original trash changed")
        return latest

    def markdown(data):
        return {p.relative_to(data): p.read_bytes() for p in (data / "root").rglob("*.md")}

    # Retain the entire stopped instance, including hidden files, for rollback.
    files = markdown(old)
    check(files, "No Markdown files in stopped instance")
    shutil.copytree(old, live)
    with serve(candidate, live, env) as site:
        latest = verify_original(site)
        site.verify_search(page["id"])
        check(markdown(live) == files, "Upgrade rewrote the Markdown files")
        site.request(path + "/revisions/" + first["id"] + "/restore", "POST", {
            "version": site.request(path)["version"], "latestRevisionId": latest["id"],
            "assetManifestHash": latest["assetManifestHash"],
        })
        site.verify(path, DRAFT, "a.txt", b"draft")
        site.save(path, DRAFT + " edited")
        site.verify(path, DRAFT + " edited", "a.txt", b"draft")
        site.delete_sample("new-trash")
        retained = site.revisions(path)
        retained_trash = site.trash()
        upgraded_cookies = list(site.cookies)
    print("PASS upgrade, Markdown bytes, roles, search, revision restore and save", flush=True)

    # Never run the previous executable on a directory modified by the
    # candidate. Keep one copy for each combination of source and target.
    def restored_sites(archive, source, snapshot_id):
        for method in ("offline", "upload", "id"):
            for existing in (True, False):
                if method == "id" and (not existing or snapshot_id is None):
                    continue
                data = root / f"{archive.stem}-{method}-{'existing' if existing else 'empty'}"
                if existing:
                    shutil.copytree(source, data)
                if method == "offline":
                    restore(data, archive)
                else:
                    with serve(candidate, data, env) as site:
                        if method == "upload":
                            site.restore_online(archive=archive)
                        else:
                            site.restore_online(snapshot_id=snapshot_id)
                yield data, existing, method
                print(f"PASS {data.name}", flush=True)

    # Format 1 omits history and trash. Format 2 replaces both collections.
    original_id = previous_id if snapshot_format == 2 else None
    for data, existing, method in restored_sites(legacy, live, original_id):
        with serve(candidate, data, env) as site:
            site.verify(path, FINAL, "b.txt", b"final")
            site.verify_search(page["id"])
            restored = site.revisions(path)
            if snapshot_format == 2:
                verify_original(site)
            else:
                site.verify_access(accounts, path)
                if existing:
                    check(restored[1:] == retained, "Legacy restore lost or duplicated local history")
                    check(site.request(historical_asset, raw=True) == b"draft", "Lost historical asset")
                else:
                    check(len(restored) == 1 and restored[0] not in original, "Invalid legacy baseline")
                check(site.trash() == (retained_trash if existing else {}), "Legacy restore changed trash")
            site.save(path, FINAL + " edited")
            site.verify(path, FINAL + " edited", "b.txt", b"final")
            if existing and method == "offline":
                inplace = data
                saved = site.revisions(path)
                saved_trash = site.trash()
                current_id = site.backup(current, 2)
                site.save(path, "post-snapshot change")
                site.delete_sample("later-trash")

    for data, _existing, _method in restored_sites(current, inplace, current_id):
        with serve(candidate, data, env) as site:
            site.verify(path, FINAL + " edited", "b.txt", b"final")
            site.verify_access(accounts, path)
            site.verify_search(page["id"])
            check(site.revisions(path) == saved, "Format 2 did not restore exact history")
            check(site.trash() == saved_trash, "Format 2 did not restore exact trash")
            check(site.request(historical_asset, raw=True) == b"draft", "Missing historical asset")
            site.save(path, FINAL + " continued")
            continued = site.revisions(path)
        with serve(candidate, data, env) as site:
            site.verify(path, FINAL + " continued", "b.txt", b"final")
            check(site.revisions(path) == continued, "History changed on restart")
    print("PASS candidate snapshot, both restore targets, save and restart", flush=True)

    rollback = root / "rollback"
    shutil.copytree(old, rollback)
    # A cold copy also restores its sessions. Follow the documented rotation
    # procedure before reopening the old version to previously signed-in users.
    rollback_env = dict(env, LEAFWIKI_JWT_SECRET=secrets.token_hex(32))
    with serve(previous, rollback, rollback_env) as site:
        site.verify_signed_out(previous_cookies)
        site.verify_signed_out(upgraded_cookies)
        verify_original(site)
        site.save(path, FINAL + " rolled back")
        site.verify(path, FINAL + " rolled back", "b.txt", b"final")
    print("PASS full-directory rollback, session rejection after key rotation and save", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("previous", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("--snapshot-format", type=int, choices=(1, 2), default=1,
                        help="expected ZIP format of the previous release (default: 1)")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="inkrill-smoke-") as directory:
        run(args.previous.resolve(strict=True), args.candidate.resolve(strict=True),
            Path(directory).resolve(), args.snapshot_format)
