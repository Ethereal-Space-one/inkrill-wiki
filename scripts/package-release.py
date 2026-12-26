#!/usr/bin/env python3
"""Build and stage InkRill's standalone GitHub Release assets locally."""

import argparse
import datetime
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parent.parent
UI = ROOT / "ui" / "leafwiki-ui"
NPM_LICENSES = ROOT / "licenses" / "npm"
NOTICE_NAME = "THIRD_PARTY_NOTICES.txt"
NOTICE_FILE = re.compile(r"^(?:licen[cs]es?|copying|notice|copyright|patents|third[-_ ]party)(?:[._ -]|$)", re.I)


def command(*args):
    return subprocess.check_output(args, cwd=ROOT, text=True).strip()


def license_files(directory):
    return sorted(path for path in directory.iterdir() if path.is_file() and NOTICE_FILE.match(path.name))


def write_notice(out, name, files, source):
    if not files:
        raise RuntimeError(f"No license or notice file for {name}")
    out.write(f"\n{'=' * 72}\n{name}\nSource {source}\n")
    for path in files:
        out.write(f"\n{path.name}\n")
        out.write(path.read_text(encoding="utf-8", errors="replace").rstrip() + "\n")


def write_notices(target, go_modules):
    lock = json.loads((UI / "package-lock.json").read_text())["packages"]
    overrides = json.loads((NPM_LICENSES / "sources.json").read_text())
    module_cache = Path(command("go", "env", "GOMODCACHE"))
    with target.open("w", encoding="utf-8") as out:
        out.write("InkRill third-party notices\n")
        out.write("Go runtime, linked Go modules, and installed frontend production dependencies.\n")
        goroot = Path(command("go", "env", "GOROOT"))
        version = command("go", "env", "GOVERSION")
        write_notice(out, f"Go {version}", license_files(goroot), f"https://github.com/golang/go/tree/{version}")
        for name, version in sorted(go_modules):
            escaped = "".join("!" + c.lower() if "A" <= c <= "Z" else c for c in name)
            folder = module_cache / f"{escaped}@{version}"
            write_notice(out, f"{name}@{version}", license_files(folder), f"https://pkg.go.dev/{name}@{version}")

        included = set()
        for path, info in sorted(lock.items()):
            if not path or info.get("dev"):
                continue
            manifest = UI / path / "package.json"
            if not manifest.is_file():
                if info.get("optional"):
                    continue
                raise RuntimeError(f"Missing installed frontend dependency {path}; run npm ci")
            package = json.loads(manifest.read_text())
            key = f"{package['name']}@{package['version']}"
            if key in included:
                continue
            included.add(key)
            declared = package.get("license") or "See included notice"
            extra = overrides.get(key, {})
            source = extra.get("source", f"https://www.npmjs.com/package/{package['name']}/v/{package['version']}")
            files = license_files(manifest.parent)
            if "license" in extra:
                files.append(NPM_LICENSES / extra["license"])
            write_notice(out, f"{key} ({declared})", files, source)
            if "licenseSource" in extra:
                out.write(f"Upstream license document {extra['licenseSource']}\n")


def build_binary(platform, stage, ldflags):
    goos, goarch = platform.split("/")
    binary = stage / platform / ("inkrill.exe" if goos == "windows" else "inkrill")
    binary.parent.mkdir(parents=True)
    print(f"Building {platform}", flush=True)
    env = {**os.environ, "CGO_ENABLED": "0", "GOOS": goos, "GOARCH": goarch}
    subprocess.run(
        ["go", "build", "-mod=readonly", "-trimpath", "-tags", "nomsgpack", "-ldflags", ldflags,
         "-o", str(binary), "./cmd/leafwiki"],
        cwd=ROOT, env=env, check=True,
    )
    modules = set()
    for line in command("go", "version", "-m", str(binary)).splitlines():
        fields = line.split()
        if len(fields) >= 3 and fields[0] == "dep":
            modules.add((fields[1], fields[2]))
    return binary, modules


def write_archive(target, entries, timestamp):
    if target.suffix == ".zip":
        date = datetime.datetime.utcfromtimestamp(max(timestamp, 315532800))
        with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for name, path, mode in entries:
                entry = zipfile.ZipInfo(name, date.timetuple()[:6])
                entry.create_system = 3
                entry.external_attr = (0o100000 | mode) << 16
                entry.compress_type = zipfile.ZIP_DEFLATED
                with archive.open(entry, "w") as dest, path.open("rb") as source:
                    shutil.copyfileobj(source, dest)
        return
    with target.open("wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", filename="", mtime=timestamp) as zipped:
        with tarfile.open(fileobj=zipped, mode="w", format=tarfile.USTAR_FORMAT) as archive:
            for name, path, mode in entries:
                entry = tarfile.TarInfo(name)
                entry.size = path.stat().st_size
                entry.mode = mode
                entry.mtime = timestamp
                with path.open("rb") as source:
                    archive.addfile(entry, source)


def checksum_line(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return f"{digest.hexdigest()}  {path.name}\n"


def package(output, version, platforms, ldflags):
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists():
        raise FileExistsError(f"{output} already exists; use a different RELEASE_DIR to rebuild")
    if not (ROOT / "internal/http/dist/index.html").is_file():
        raise RuntimeError("Embedded frontend is missing; run make ui")
    source_revision = command("git", "rev-parse", "HEAD")
    timestamp = int(command("git", "show", "-s", "--format=%ct", "HEAD"))
    with tempfile.TemporaryDirectory(prefix=".inkrill-package-", dir=output.parent) as temporary:
        stage = Path(temporary)
        assets = stage / "assets"
        assets.mkdir()
        modules = set()
        binaries = {}
        for platform in platforms:
            binary, linked = build_binary(platform, stage / "build", ldflags)
            binaries[platform] = binary
            modules.update(linked)

        for name in ("LICENSE", "NOTICE"):
            shutil.copyfile(ROOT / name, assets / name)
        for name in ("install.sh", "update.sh"):
            shutil.copyfile(ROOT / name, assets / name)
            (assets / name).chmod(0o755)
        notes = assets / NOTICE_NAME
        write_notices(notes, modules)
        provenance = assets / "BUILD.txt"
        provenance.write_text(
            f"version={version}\nsource_commit={source_revision}\ngo={command('go', 'env', 'GOVERSION')}\n"
            f"node={command('node', '--version')}\n",
            encoding="utf-8",
        )
        documentation = (
            "README.md", "README.en.md", ".env.example",
            "assets/readme/inkrill-preview.png", "assets/readme/inkrill-preview-en.png",
        )
        common = [(name, ROOT / name, 0o644) for name in documentation]
        common += [(path.name, path, 0o644) for path in (assets / "LICENSE", assets / "NOTICE", notes, provenance)]
        for platform, binary in binaries.items():
            stem = f"inkrill-{version}-{platform.replace('/', '-')}"
            extension = ".zip" if platform.startswith("windows/") else ".tar.gz"
            entries = [(binary.name, binary, 0o755)] + common
            if platform.startswith("linux/"):
                entries += [(name, assets / name, 0o755) for name in ("install.sh", "update.sh")]
                raw = assets / stem
                shutil.copyfile(binary, raw)
                raw.chmod(0o755)
                (assets / (stem + ".sha256")).write_text(checksum_line(raw), encoding="ascii")
            write_archive(assets / (stem + extension), entries, timestamp)

        manifest = "".join(checksum_line(path) for path in sorted(assets.iterdir()))
        (assets / "SHA256SUMS").write_text(manifest, encoding="ascii")
        assets.rename(output)
    print(f"Release assets staged at {output}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True)
    parser.add_argument("--release-dir", type=Path, required=True)
    parser.add_argument("--ldflags", required=True)
    parser.add_argument("platforms", nargs="+")
    args = parser.parse_args()
    if not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", args.version):
        parser.error("version must look like v0.1.0")
    if any(not re.fullmatch(r"(?:linux|darwin|windows)/(?:amd64|arm64|386)", p) for p in args.platforms):
        parser.error("unsupported build target")
    package(args.release_dir.resolve() / args.version, args.version, args.platforms, args.ldflags)


if __name__ == "__main__":
    main()
