#!/bin/bash
set -euo pipefail

REPOSITORY="Ethereal-Space-one/inkrill-wiki"
ROOT="${INKRILL_INSTALL_ROOT:-}"
BINARY="$ROOT/usr/local/bin/inkrill"
CONFIG_FILE="$ROOT/etc/inkrill/.env"
UNIT_FILE="$ROOT/etc/systemd/system/inkrill.service"
UNIT="inkrill.service"
MAX_BINARY_BYTES=$((256 * 1024 * 1024))
MAX_CHECKSUM_BYTES=4096
ENV_FILE=""
RELEASE_DIR=""
VERSION=""
RUN_USER="${SUDO_USER:-}"
INTERACTIVE=1
DATA_DIR="$ROOT/var/lib/inkrill"
PORT=8080
HOST=127.0.0.1
ARCH=""
JWT_SECRET=""
ADMIN_PASSWORD=""
DISABLE_AUTH=false

usage() {
    printf '%s\n' "Usage: $0 [--user <account>] [--version <vX.Y.Z>] [--release-dir <directory>]" \
        '            [--non-interactive --env-file <path>]' \
        'Use --release-dir with --version to install from verified local release files.' \
        'The service runs as an existing non-root account (defaults to the sudo caller).'
}

die() {
    printf 'Error: %s\n' "$*" >&2
    exit 1
}

while (( $# )); do
    case "$1" in
        -h|-help|--help) usage; exit 0 ;;
        -non-interactive|--non-interactive) INTERACTIVE=0; shift ;;
        -env-file|--env-file) [[ $# -gt 1 && -n "$2" ]] || die '--env-file requires an argument'; ENV_FILE="$2"; INTERACTIVE=0; shift 2 ;;
        --version) [[ $# -gt 1 && -n "$2" ]] || die '--version requires an argument'; VERSION="$2"; shift 2 ;;
        --release-dir) [[ $# -gt 1 && -n "$2" ]] || die '--release-dir requires an argument'; RELEASE_DIR="$2"; shift 2 ;;
        --user) [[ $# -gt 1 && -n "$2" ]] || die '--user requires an argument'; RUN_USER="$2"; shift 2 ;;
        *) die "Unknown option: $1" ;;
    esac
done

[[ "$(uname -s)" == Linux ]] || die 'This systemd installer is only for Linux.'
case "$(uname -m)" in
    x86_64) detected_arch=amd64 ;;
    aarch64|arm64) detected_arch=arm64 ;;
    i[3-6]86) detected_arch=386 ;;
    *) die 'This CPU architecture has no Linux release binary.' ;;
esac
[[ -z "$ROOT" || "$ROOT" =~ ^/[A-Za-z0-9_./-]+$ ]] || die 'Invalid installation root.'
RUN_USER="${RUN_USER:-$(id -un)}"
[[ "$RUN_USER" =~ ^[A-Za-z_][A-Za-z0-9_-]*$ ]] || die 'Invalid service account name.'
run_uid=$(id -u "$RUN_USER") || die 'The service account does not exist.'
[[ "$run_uid" != 0 ]] || die 'Specify an existing non-root service account with --user, or run with sudo from that account.'
run_gid=$(id -g "$RUN_USER")

for command in sha256sum systemctl flock; do
    command -v "$command" >/dev/null 2>&1 || die "$command is required."
done

file_version=""
if (( INTERACTIVE )); then
    read -rsp 'JWT signing secret: ' JWT_SECRET; printf '\n'
    read -rsp 'Initial admin password: ' ADMIN_PASSWORD; printf '\n'
    read -rp "Listen address [$HOST]: " answer; HOST="${answer:-$HOST}"
    read -rp "Port [$PORT]: " answer; PORT="${answer:-$PORT}"
    read -rp "Data directory [$DATA_DIR]: " answer; DATA_DIR="${answer:-$DATA_DIR}"
    read -rp 'Allow plain HTTP for local testing? [y/N]: ' answer
    allow_insecure=false
    [[ "$answer" == y || "$answer" == Y ]] && allow_insecure=true
else
    [[ -n "$ENV_FILE" && -f "$ENV_FILE" && -r "$ENV_FILE" ]] || die 'Non-interactive installation requires a readable --env-file.'
    (( $(wc -c < "$ENV_FILE") <= 1048576 )) || die 'The environment file is too large.'
    entry_pattern='^[[:blank:]]*(LEAFWIKI_[A-Z0-9_]+)[[:blank:]]*=(.*)$'
    env_entries=()
    while IFS= read -r line || [[ -n "$line" ]]; do
        line="${line%$'\r'}"
        [[ "$line" =~ ^[[:blank:]]*(\#.*)?$ ]] && continue
        [[ "$line" =~ $entry_pattern ]] || die 'The environment file must contain LEAFWIKI_ settings and comments.'
        key="${BASH_REMATCH[1]}"
        raw_value="${BASH_REMATCH[2]}"
        env_entries+=("$key=$raw_value")
        value="${raw_value#"${raw_value%%[![:blank:]]*}"}"
        value="${value%"${value##*[![:blank:]]}"}"
        case "$value" in
            \"*\"|\'*\') value="${value:1:${#value}-2}" ;;
            \"*|\'*) die "Unclosed quote in $key." ;;
        esac
        case "$key" in
            LEAFWIKI_ARCH) ARCH="$value" ;;
            LEAFWIKI_VERSION) file_version="$value" ;;
            LEAFWIKI_DATA_DIR) DATA_DIR="${value:-$DATA_DIR}" ;;
            LEAFWIKI_HOST) HOST="${value:-$HOST}" ;;
            LEAFWIKI_PORT) PORT="${value:-$PORT}" ;;
            LEAFWIKI_JWT_SECRET) JWT_SECRET="$value" ;;
            LEAFWIKI_ADMIN_PASSWORD) ADMIN_PASSWORD="$value" ;;
            LEAFWIKI_DISABLE_AUTH) DISABLE_AUTH="${value:-false}" ;;
        esac
    done < "$ENV_FILE"
fi

ARCH="${ARCH:-$detected_arch}"
[[ "$ARCH" == "$detected_arch" ]] || die "The requested architecture does not match this machine ($detected_arch)."
[[ "$PORT" =~ ^[0-9]{1,5}$ ]] && (( 10#$PORT >= 1 && 10#$PORT <= 65535 )) || die 'Use a port between 1 and 65535.'
case "$DISABLE_AUTH" in
    true|1) ;;
    false|0)
        (( ${#JWT_SECRET} >= 32 )) || die 'Set LEAFWIKI_JWT_SECRET to at least 32 characters.'
        (( ${#ADMIN_PASSWORD} >= 8 )) || die 'Set LEAFWIKI_ADMIN_PASSWORD to at least 8 characters.' ;;
    *) die 'LEAFWIKI_DISABLE_AUTH must be true or false.' ;;
esac
DATA_DIR=$(realpath -m -- "$DATA_DIR") || die 'Could not resolve the data directory.'
[[ "$DATA_DIR" != / && ! "$DATA_DIR" =~ [[:cntrl:]] ]] || die 'Invalid data directory.'

download() {
    curl --disable --fail --silent --show-error --location --max-redirs 5 --proto '=https' \
        --proto-redir '=https' --connect-timeout 10 --max-time 180 \
        --max-filesize "$3" --output "$2" "$1"
}

VERSION="${VERSION:-$file_version}"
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

binary_dir=$(dirname -- "$BINARY")
mkdir -p -- "$binary_dir"
exec 9>>"$binary_dir/.inkrill-maintenance.lock"
flock -n 9 || die 'Another InkRill installation or update is running.'
[[ ! -e "$BINARY" && ! -L "$BINARY" && ! -e "$UNIT_FILE" && ! -L "$UNIT_FILE" ]] || die 'InkRill is already installed. Use update.sh to upgrade it.'

stage=$(mktemp -d "$binary_dir/.inkrill-install.XXXXXX")
config_stage="" config_backup="" unit_stage=""
installed_binary=0 installed_config=0 installed_unit=0 completed=0
cleanup() {
    local status=$?
    trap - EXIT
    if (( !completed )); then
        if (( installed_unit )); then
            systemctl disable --now "$UNIT" >/dev/null 2>&1 || true
            rm -f -- "$UNIT_FILE"
            systemctl daemon-reload >/dev/null 2>&1 || true
        fi
        if (( installed_config )); then
            if [[ -n "$config_backup" ]]; then
                if ! mv -fT -- "$config_backup" "$CONFIG_FILE"; then
                    printf 'Error: Could not restore the previous config. Its backup is at %s.\n' "$config_backup" >&2
                    config_backup=""
                fi
            else
                rm -f -- "$CONFIG_FILE"
            fi
        fi
        if (( installed_binary )); then rm -f -- "$BINARY"; fi
    fi
    [[ -z "$config_stage" ]] || rm -f -- "$config_stage"
    [[ -z "$config_backup" ]] || rm -f -- "$config_backup"
    [[ -z "$unit_stage" ]] || rm -f -- "$unit_stage"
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
verify_checksum "$candidate" "$checksum" "$name" || die 'Release checksum verification failed.'

write_env_value() {
    local value="${2//\\/\\\\}"
    value="${value//\"/\\\"}"
    printf '%s="%s"\n' "$1" "$value"
}

config_dir=$(dirname -- "$CONFIG_FILE")
unit_dir=$(dirname -- "$UNIT_FILE")
mkdir -p -- "$config_dir" "$unit_dir"
[[ ! -L "$CONFIG_FILE" && ( ! -e "$CONFIG_FILE" || -f "$CONFIG_FILE" ) ]] || die 'The existing config is not a regular file.'
if [[ -f "$CONFIG_FILE" ]]; then
    config_backup=$(mktemp "$config_dir/.inkrill-env-backup.XXXXXX")
    cp -- "$CONFIG_FILE" "$config_backup"
fi
config_stage=$(mktemp "$config_dir/.inkrill-env.XXXXXX")
{
    if (( INTERACTIVE )); then
        write_env_value LEAFWIKI_JWT_SECRET "$JWT_SECRET"
        write_env_value LEAFWIKI_ADMIN_PASSWORD "$ADMIN_PASSWORD"
        write_env_value LEAFWIKI_ALLOW_INSECURE "$allow_insecure"
    else
        printf '%s\n' "${env_entries[@]}"
    fi
    write_env_value LEAFWIKI_DATA_DIR "$DATA_DIR"
    write_env_value LEAFWIKI_PORT "$PORT"
    write_env_value LEAFWIKI_HOST "$HOST"
} > "$config_stage"
chmod 0600 "$config_stage"

unit_stage=$(mktemp "$unit_dir/.inkrill-service.XXXXXX")
cat > "$unit_stage" <<EOF
[Unit]
Description=InkRill
After=network.target

[Service]
User=$RUN_USER
EnvironmentFile=$CONFIG_FILE
ExecStart=$BINARY
Restart=on-failure

[Install]
WantedBy=multi-user.target
EOF
chmod 0644 "$unit_stage"
chmod 0755 "$candidate"
if [[ ! -e "$DATA_DIR" ]]; then
    install -d -m 0700 -o "$run_uid" -g "$run_gid" -- "$DATA_DIR"
fi
[[ -d "$DATA_DIR" ]] || die 'The data directory is not a directory.'

mv -fT -- "$candidate" "$BINARY"
installed_binary=1
mv -fT -- "$config_stage" "$CONFIG_FILE"
installed_config=1
mv -fT -- "$unit_stage" "$UNIT_FILE"
installed_unit=1
systemctl daemon-reload || die 'Could not load the InkRill service unit.'
systemctl start "$UNIT" || die 'InkRill could not be started.'
systemctl is-active --quiet "$UNIT" || die 'The InkRill service is not active.'
systemctl enable "$UNIT" || die 'The InkRill service could not be enabled.'
completed=1
printf 'InkRill v%s installed. Listener: %s:%s. Data: %s\n' "$VERSION" "$HOST" "$PORT" "$DATA_DIR"
