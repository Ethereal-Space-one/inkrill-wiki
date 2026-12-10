#!/usr/bin/env python3
"""Boot the pinned InkRill v0.1.0 package and upgrade a synthetic wiki."""

import argparse
from contextlib import contextmanager
import hashlib
import http.cookiejar
import json
import os
from pathlib import Path
import platform
import re
import secrets
import shutil
import signal
import socket
import subprocess
import tarfile
import tempfile
import time
from urllib import error, parse, request
import zipfile


RELEASE = "v0.1.0"
RELEASE_URL = f"https://github.com/Ethereal-Space-one/inkrill-wiki/releases/download/{RELEASE}"
CHECKSUMS = {
    "darwin-amd64": "b65ea30eda86e434fe497577966854ff0ce3732c0ebd4fab7116bb836feedd69",
    "darwin-arm64": "3b44eb160d5e8759dae31e50f3ac8dd2eaba758f592395bcbbcad0ef96a6635b",
    "linux-amd64": "a5012fdbb12ed74e77d80dedc9783fcba7c82cd5eaff09efffae5702c7230d14",
    "linux-386": "afeb7125cba643bfcea69fc46dd7fbcf6f597cd6b1948673e53760e6029de63a",
    "windows-amd64": "10fac6ccffd9869bd1c38149b4f179d4464e352aa8fce41d2ba44e2e4dee0694",
}
TITLE = "Package upgrade check"
SLUG = "package-upgrade-check"
PAGE_PATH = f"/api/pages/by-path?path={SLUG}"
ATTACHMENT = b"InkRill package upgrade fixture.\n"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def check_host(target):
    machine = {"x86_64": "amd64", "amd64": "amd64", "arm64": "arm64", "aarch64": "arm64"}
    host = f"{platform.system().lower()}-{machine.get(platform.machine().lower())}"
    require(host == target or (host, target) == ("linux-amd64", "linux-386"),
            f"cannot run {target} on {host}")
    if target == "darwin-amd64":
        translated = subprocess.run(["sysctl", "-n", "sysctl.proc_translated"],
                                    capture_output=True, text=True, timeout=5)
        require(translated.stdout.strip() != "1", "Intel check must use native x64 macOS")
    print(f"Host {host}, target {target}", flush=True)


def release_binary(work, target, release_dir):
    windows = target.startswith("windows-")
    extension = ".zip" if windows else ".tar.gz"
    name = f"inkrill-{RELEASE}-{target}{extension}"
    if release_dir:
        archive = release_dir / name
    else:
        archive = work / name
        with request.urlopen(f"{RELEASE_URL}/{name}", timeout=60) as source, archive.open("wb") as output:
            shutil.copyfileobj(source, output)
    checksum = hashlib.sha256()
    with archive.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            checksum.update(block)
    sha256 = checksum.hexdigest()
    require(sha256 == CHECKSUMS[target], f"unexpected SHA-256 for {name}: {sha256}")
    print(f"Verified {name} SHA-256 {sha256}", flush=True)

    member = "inkrill.exe" if windows else "inkrill"
    binary = work / member
    with binary.open("wb") as output:
        if windows:
            with zipfile.ZipFile(archive) as package, package.open(member) as source:
                shutil.copyfileobj(source, output)
        else:
            with tarfile.open(archive, "r:gz") as package:
                entry = package.getmember(member)
                require(entry.isfile(), f"{member} is not a regular file")
                with package.extractfile(entry) as source:
                    shutil.copyfileobj(source, output)
    binary.chmod(0o700)
    return binary


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Client:
    def __init__(self, port):
        self.origin = f"http://127.0.0.1:{port}"
        self.cookies = http.cookiejar.CookieJar()
        self.http = request.build_opener(request.ProxyHandler({}), NoRedirect(),
                                         request.HTTPCookieProcessor(self.cookies))

    def call(self, path, method="GET", body=None, content_type="application/json", status=200):
        require(path.startswith("/") and not parse.urlsplit(path).netloc, "expected local server path")
        headers = {"Content-Type": content_type} if body is not None else {}
        if method != "GET":
            token = next((cookie.value for cookie in self.cookies if cookie.name.endswith("_csrf")), "")
            headers["X-CSRF-Token"] = parse.unquote(token)
        if isinstance(body, dict):
            body = json.dumps(body).encode()
        req = request.Request(self.origin + path, data=body, headers=headers, method=method)
        try:
            response = self.http.open(req, timeout=4)
        except error.HTTPError as exc:
            response = exc
        with response:
            require(response.code == status, f"{method} {path}: expected HTTP {status}, got {response.code}")
            return response.read()

    def login(self, password):
        self.call("/api/auth/login", "POST", {"identifier": "admin", "password": password})
        require(json.loads(self.call("/api/auth/me"))["role"] == "admin", "administrator login failed")


def stop_server(process):
    if process.poll() is not None:
        require(process.returncode == 0, f"server exited with status {process.returncode}")
        return
    if os.name == "nt":
        try:
            process.send_signal(signal.CTRL_BREAK_EVENT)
            process.wait(timeout=5)
            require(process.returncode == 0, f"server exited with status {process.returncode}")
            return
        except (OSError, subprocess.TimeoutExpired):
            print("Windows runner stopped the server through process termination", flush=True)
            process.terminate()
            process.wait(timeout=5)
            return
    process.terminate()
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=5)
        raise RuntimeError("server did not stop within the shutdown timeout") from None
    require(process.returncode == 0, f"server exited with status {process.returncode}")


@contextmanager
def server(binary, version, work, data, password, secret):
    label = subprocess.check_output([str(binary), "--version"], cwd=work, text=True, timeout=10).strip()
    require(label == f"inkrill version {version}", f"unexpected binary version: {label}")
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    command = [str(binary), "--host", "127.0.0.1", "--port", str(port),
               "--allow-insecure", "--data-dir", str(data)]
    env = {**os.environ, "LEAFWIKI_ADMIN_PASSWORD": password, "LEAFWIKI_JWT_SECRET": secret}
    flags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    log = work / f"server-{version}.log"
    with log.open("wb") as output:
        child = subprocess.Popen(command, cwd=work, env=env, stdout=output, stderr=subprocess.STDOUT,
                                 creationflags=flags)
        try:
            client = Client(port)
            deadline = time.monotonic() + 30
            while True:
                require(child.poll() is None, f"server exited during startup: {child.returncode}")
                try:
                    client.call("/api/health")
                    break
                except (error.URLError, TimeoutError):
                    require(time.monotonic() < deadline, "server startup timed out")
                    time.sleep(0.2)
            html = client.call("/").decode()
            script = re.search(r'<script\b[^>]*?src="(/(?:assets|static)/[^"]+\.js)"', html)
            require(script and len(client.call(script.group(1))) > 1024, "embedded UI bundle missing")
            client.login(password)
            print(f"Started {label}; health, embedded frontend and login passed", flush=True)
            yield client
        except Exception:
            lines = log.read_text(encoding="utf-8", errors="replace").splitlines()
            for line in lines[-12:]:
                print(line.replace(password, "[redacted]").replace(secret, "[redacted]"), flush=True)
            raise
        finally:
            stop_server(child)


def create_fixture(client):
    page = json.loads(client.call("/api/pages", "POST", {
        "parentId": None, "title": TITLE, "slug": SLUG, "kind": "page",
    }, status=201))
    page_path = f"/api/pages/{page['id']}"
    boundary = "InkRillPackage" + secrets.token_hex(12)
    start = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; '
             'filename="package-proof.txt"\r\nContent-Type: text/plain\r\n\r\n').encode()
    end = f"\r\n--{boundary}--\r\n".encode()
    asset = json.loads(client.call(page_path + "/assets", "POST", start + ATTACHMENT + end,
                                   f"multipart/form-data; boundary={boundary}", status=201))["file"]
    content = f"# Package upgrade\n\n合成文档\n\n[Attachment]({asset})\n"
    client.call(page_path, "PUT", {
        "title": TITLE, "slug": SLUG, "content": content, "version": page["version"], "tags": [], "properties": {},
    })
    return page["id"], content, asset


def verify_fixture(client, fixture):
    page_id, content, asset = fixture
    page = json.loads(client.call(PAGE_PATH))
    require((page["id"], page["title"], page["content"]) == (page_id, TITLE, content),
            "document ID, title or Markdown changed")
    require(client.call(asset) == ATTACHMENT, "attachment bytes changed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", choices=CHECKSUMS, required=True)
    parser.add_argument("--candidate", type=Path, required=True)
    parser.add_argument("--candidate-version", required=True)
    parser.add_argument("--release-dir", type=Path, help="use a local copy of the pinned published archive")
    args = parser.parse_args()
    check_host(args.target)
    require(re.fullmatch(r"[a-zA-Z0-9._+-]+", args.candidate_version) and args.candidate_version != RELEASE,
            "candidate needs a distinct version label")
    candidate = args.candidate.resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="inkrill-upgrade-") as root:
        work = Path(root)
        data = work / "data"
        baseline = release_binary(work, args.target, args.release_dir)
        password = secrets.token_urlsafe(24)
        secret = secrets.token_urlsafe(32)
        with server(baseline, RELEASE, work, data, password, secret) as client:
            fixture = create_fixture(client)
            verify_fixture(client, fixture)
        print("Baseline stopped after creating and reading the document and attachment", flush=True)
        with server(candidate, args.candidate_version, work, data, password, secret) as client:
            verify_fixture(client, fixture)
        print("Upgrade passed: document ID, title, Markdown and attachment bytes preserved", flush=True)


if __name__ == "__main__":
    main()
