#!/bin/bash
set -euo pipefail

REPOSITORY="Ethereal-Space-one/inkrill-wiki"
RELEASE_DIR=""
VERSION=""
ROOT="${INKRILL_INSTALL_ROOT:-}"
BINARY="$ROOT/usr/local/bin/inkrill"
UNIT="inkrill.service"
MAX_BINARY_BYTES=$((256 * 1024 * 1024))
MAX_CHECKSUM_BYTES=4096

usage() {
    printf '%s\n' "Usage: $0 [--version <vX.Y.Z>] [--release-dir <directory>]" \
        'Use --release-dir with --version to update from verified local release files.'
}

die() {
    printf 'Error: %s\n' "$*" >&2
    exit 1
}

while (( $# )); do
    case "$1" in
        -h|--help) usage; exit 0 ;;
        --version) [[ $# -gt 1 && -n "$2" ]] || die '--version requires an argument'; VERSION="$2"; shift 2 ;;
        --release-dir) [[ $# -gt 1 && -n "$2" ]] || die '--release-dir requires an argument'; RELEASE_DIR="$2"; shift 2 ;;
        *) die "Unknown option: $1" ;;
    esac
done

[[ "$(uname -s)" == Linux ]] || die 'This systemd updater is only for Linux.'
case "$(uname -m)" in
    x86_64) ARCH=amd64 ;;
    aarch64|arm64) ARCH=arm64 ;;
    i[3-6]86) ARCH=386 ;;
    *) die 'This CPU architecture has no Linux release binary.' ;;
esac
[[ -z "$ROOT" || "$ROOT" =~ ^/[A-Za-z0-9_./-]+$ ]] || die 'Invalid installation root.'

for command in sha256sum systemctl flock; do
    command -v "$command" >/dev/null 2>&1 || die "$command is required."
done
[[ -f "$BINARY" && -x "$BINARY" && ! -L "$BINARY" ]] || die "No regular executable installed at $BINARY."

download() {
    curl --disable --fail --silent --show-error --location --max-redirs 5 --proto '=https' \
        --proto-redir '=https' --connect-timeout 10 --max-time 180 \
        --max-filesize "$3" --output "$2" "$1"
}

if [[ -n "$RELEASE_DIR" ]]; then
    [[ -n "$VERSION" ]] || die 'Specify --version when using local release files.'
    [[ -d "$RELEASE_DIR" ]] || die 'Local release directory does not exist.'
else
    command -v curl >/dev/null 2>&1 || die 'curl is required to download releases.'
    if [[ -z "$VERSION" ]]; then
        release_json=$(curl --disable --fail --silent --show-error --proto '=https' --connect-timeout 10 \
            --max-time 30 --max-filesize 1048576 "https://api.github.com/repos/$REPOSITORY/releases/latest") || die 'Could not find the latest release.'
        version_pattern='"tag_name"[[:space:]]*:[[:space:]]*"(v[0-9]+\.[0-9]+\.[0-9]+)"'
        [[ "$release_json" =~ $version_pattern ]] || die 'The latest release does not have a supported version tag.'
        VERSION="${BASH_REMATCH[1]}"
    fi
fi
VERSION="${VERSION#v}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'Use a version in X.Y.Z format.'

# Read one checksum record and verify it against the exact binary we stage.
verify_checksum() {
    local binary="$1" checksum="$2" name="$3" record expected recorded_name actual
    local pattern='^([0-9a-fA-F]{64})([[:blank:]]+(\*?[^[:space:]]+))?$'
    [[ -s "$binary" && -f "$checksum" ]] || return 1
    (( $(wc -c < "$binary") <= MAX_BINARY_BYTES && $(wc -c < "$checksum") <= MAX_CHECKSUM_BYTES )) || return 1
    record=$(< "$checksum")
    [[ "$record" =~ $pattern ]] || return 1
    expected="${BASH_REMATCH[1]}"
    recorded_name="${BASH_REMATCH[3]-}"
    recorded_name="${recorded_name#\*}"
    [[ -z "$recorded_name" || "${recorded_name##*/}" == "$name" ]] || return 1
    actual=$(sha256sum -- "$binary") || return 1
    [[ "${actual%% *}" == "$(printf '%s' "$expected" | tr 'A-F' 'a-f')" ]]
}

binary_dir="$(dirname -- "$BINARY")"
exec 9>>"$binary_dir/.inkrill-maintenance.lock"
flock -n 9 || die 'Another InkRill installation or update is running.'
stage=$(mktemp -d "$binary_dir/.inkrill-update.XXXXXX")
replaced=0
completed=0
cleanup() {
    local status=$?
    trap - EXIT
    if (( replaced && !completed )); then
        if ! mv -fT -- "$stage/previous" "$BINARY"; then
            printf 'Error: Automatic rollback failed; previous binary kept at %s/previous.\n' "$stage" >&2
            exit 1
        fi
        if systemctl restart "$UNIT" && systemctl is-active --quiet "$UNIT"; then
            printf '%s\n' 'The previous InkRill binary has been restored.' >&2
        else
            printf '%s\n' 'The previous binary has been restored, but the service could not be restarted.' >&2
        fi
    fi
    rm -rf -- "$stage"
    exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

name="inkrill-v${VERSION}-linux-${ARCH}"
candidate="$stage/$name"
checksum="$candidate.sha256"
if [[ -n "$RELEASE_DIR" ]]; then
    [[ -f "$RELEASE_DIR/$name" && ! -L "$RELEASE_DIR/$name" && -f "$RELEASE_DIR/$name.sha256" && ! -L "$RELEASE_DIR/$name.sha256" ]] || die 'Release binary or checksum is missing.'
    (( $(wc -c < "$RELEASE_DIR/$name") <= MAX_BINARY_BYTES && $(wc -c < "$RELEASE_DIR/$name.sha256") <= MAX_CHECKSUM_BYTES )) || die 'Local release files exceed the download size limits.'
    cp -- "$RELEASE_DIR/$name" "$candidate"
    cp -- "$RELEASE_DIR/$name.sha256" "$checksum"
else
    url="https://github.com/$REPOSITORY/releases/download/v$VERSION/$name"
    download "$url.sha256" "$checksum" "$MAX_CHECKSUM_BYTES" || die 'Could not download the release checksum.'
    download "$url" "$candidate" "$MAX_BINARY_BYTES" || die 'Could not download the release binary.'
fi
verify_checksum "$candidate" "$checksum" "$name" || die 'Release checksum verification failed. The installed binary is unchanged.'

chmod 0755 "$candidate"
cp -p -- "$BINARY" "$stage/previous"
mv -fT -- "$candidate" "$BINARY"
replaced=1
systemctl restart "$UNIT" || die 'The upgraded InkRill service failed to start.'
systemctl is-active --quiet "$UNIT" || die 'The upgraded InkRill service is not active.'
completed=1
printf 'InkRill upgraded to v%s.\n' "$VERSION"
