#!/bin/bash
# Check local release installation and rollback without writing host paths or contacting GitHub.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work/shims" "$work/releases"

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }

cat > "$work/shims/uname" <<'EOF'
#!/bin/bash
case "$1" in -s) echo Linux;; -m) echo x86_64;; *) exit 1;; esac
EOF
cat > "$work/shims/id" <<'EOF'
#!/bin/bash
case "$1" in -u|-g) echo 1000;; -un) echo ink-test;; *) exit 1;; esac
EOF
cat > "$work/shims/flock" <<'EOF'
#!/bin/bash
exit 0
EOF
cat > "$work/shims/realpath" <<'EOF'
#!/bin/bash
exec python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "${@: -1}"
EOF
cat > "$work/shims/mv" <<'EOF'
#!/bin/bash
exec python3 -c 'import os,sys; os.replace(*sys.argv[1:])' "${@: -2}"
EOF
cat > "$work/shims/install" <<'EOF'
#!/bin/bash
mkdir -p -- "${@: -1}"
chmod 0700 "${@: -1}"
EOF
cat > "$work/shims/curl" <<'EOF'
#!/bin/bash
echo 'unexpected external request' >&2
exit 1
EOF
cat > "$work/shims/systemctl" <<'EOF'
#!/bin/bash
set -eu
printf '%s\n' "$*" >> "$INKRILL_INSTALL_ROOT/systemctl.log"
case "$1" in
    start) [[ "${TEST_FAIL_START:-0}" != 1 ]];;
    restart) [[ $(cat "$INKRILL_INSTALL_ROOT/usr/local/bin/inkrill") != broken-binary ]];;
    daemon-reload|is-active|enable|disable) exit 0;;
    *) exit 1;;
esac
EOF
chmod +x "$work/shims/"*
export PATH="$work/shims:$PATH"

release_file() {
    local version="$1" body="$2" name
    name="inkrill-v$version-linux-amd64"
    printf '%s\n' "$body" > "$work/releases/$name"
    (cd "$work/releases" && sha256sum "$name" > "$name.sha256")
}

release_file 0.1.0 initial-binary
release_file 0.1.1 updated-binary
release_file 0.1.2 broken-binary
release_file 0.1.3 checksum-mismatch
printf '%064d  %s\n' 0 inkrill-v0.1.3-linux-amd64 > "$work/releases/inkrill-v0.1.3-linux-amd64.sha256"
release_file 0.1.4 mislabeled-binary
sed 's/inkrill-v0.1.4-linux-amd64/other-file/' "$work/releases/inkrill-v0.1.4-linux-amd64.sha256" > "$work/mislabeled"
cp "$work/mislabeled" "$work/releases/inkrill-v0.1.4-linux-amd64.sha256"
release_file 0.1.5 duplicate-checksum
cat "$work/releases/inkrill-v0.1.5-linux-amd64.sha256" >> "$work/mislabeled"
cp "$work/mislabeled" "$work/releases/inkrill-v0.1.5-linux-amd64.sha256"
release_file 0.1.6 legacy-checksum-path
sed 's/  inkrill/  releases\/inkrill/' "$work/releases/inkrill-v0.1.6-linux-amd64.sha256" > "$work/legacy"
cp "$work/legacy" "$work/releases/inkrill-v0.1.6-linux-amd64.sha256"

export INKRILL_INSTALL_ROOT="$work/installation"
export SUDO_USER=ink-test
env_file="$work/user.env"
data_dir="$work/墨溪 数据"
{
    printf 'LEAFWIKI_DATA_DIR="%s"\n' "$data_dir"
    printf '%s\n' 'LEAFWIKI_JWT_SECRET="test-only-long-signing-secret-123456"' \
        'LEAFWIKI_ADMIN_PASSWORD="test-only-password"' \
        'LEAFWIKI_SMTP_FROM_NAME="墨溪 知识库"' \
        'LEAFWIKI_INJECT_CODE_IN_HEADER="$(touch unexpected-file)"'
} > "$env_file"
binary="$INKRILL_INSTALL_ROOT/usr/local/bin/inkrill"
config="$INKRILL_INSTALL_ROOT/etc/inkrill/.env"
unit="$INKRILL_INSTALL_ROOT/etc/systemd/system/inkrill.service"

cd "$work"
run_install() { bash "$repo/install.sh" --non-interactive --env-file "$env_file" --release-dir "$work/releases" --version "$1"; }
run_update() { bash "$repo/update.sh" --release-dir "$work/releases" --version "$1"; }

run_install v0.1.0
[[ -x "$binary" && $(cat "$binary") == initial-binary ]] || fail 'wrong initial binary'
[[ ! -e "$work/unexpected-file" ]] || fail 'env file was sourced as code'
[[ -d "$data_dir" ]] || fail 'Unicode data directory was not created'
python3 -c 'import os,stat,sys; assert stat.S_IMODE(os.stat(sys.argv[1]).st_mode)==0o600' "$config" || fail 'config is not private'
grep -Fx "LEAFWIKI_DATA_DIR=\"$data_dir\"" "$config" >/dev/null || fail 'data directory changed in config'
grep -Fx 'LEAFWIKI_SMTP_FROM_NAME="墨溪 知识库"' "$config" >/dev/null || fail 'Unicode environment value changed'
grep -Fx "EnvironmentFile=$config" "$unit" >/dev/null || fail 'unit does not use installed config'
grep -Fx 'User=ink-test' "$unit" >/dev/null || fail 'unit does not use the non-root service user'

if run_install 0.1.1 >/dev/null 2>&1; then fail 'install overwrote an existing deployment'; fi
[[ $(cat "$binary") == initial-binary ]] || fail 'reinstall changed the existing binary'
for version in 0.1.3 0.1.4 0.1.5 0.1.99 '../unsafe'; do
    if run_update "$version" >/dev/null 2>&1; then fail "unverified release $version was installed"; fi
    [[ $(cat "$binary") == initial-binary ]] || fail 'failed verification changed the binary'
done

run_update 0.1.1
[[ $(cat "$binary") == updated-binary ]] || fail 'valid update did not replace the binary'
if run_update 0.1.2 >/dev/null 2>&1; then fail 'reported success after failed restart'; fi
[[ $(cat "$binary") == updated-binary ]] || fail 'failed restart did not restore the previous binary'
run_update 0.1.6
[[ $(cat "$binary") == legacy-checksum-path ]] || fail 'legacy checksum records stopped working'

export INKRILL_INSTALL_ROOT="$work/failing-install"
mkdir -p "$INKRILL_INSTALL_ROOT/etc/inkrill"
printf '%s\n' 'existing config' > "$INKRILL_INSTALL_ROOT/etc/inkrill/.env"
if TEST_FAIL_START=1 run_install 0.1.0 >/dev/null 2>&1; then fail 'reported success after failed first start'; fi
[[ ! -e "$INKRILL_INSTALL_ROOT/usr/local/bin/inkrill" ]] || fail 'failed installation retained binary'
[[ ! -e "$INKRILL_INSTALL_ROOT/etc/systemd/system/inkrill.service" ]] || fail 'failed installation retained unit'
[[ $(cat "$INKRILL_INSTALL_ROOT/etc/inkrill/.env") == 'existing config' ]] || fail 'failed installation changed the pre-existing config'

export INKRILL_INSTALL_ROOT="$work/rejected-config"
printf '%s\n' 'PATH=/untrusted' > "$env_file"
if run_install 0.1.0 >/dev/null 2>&1; then fail 'unsafe environment assignment was accepted'; fi
[[ ! -e "$INKRILL_INSTALL_ROOT/usr/local/bin/inkrill" ]] || fail 'rejected environment modified deployment'
printf '%s\n' 'PASS verified release install, update, checksum rejection, and rollback'
