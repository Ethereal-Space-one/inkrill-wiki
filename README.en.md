# InkRill · 墨溪

[简体中文](README.md) · **English**

Write, search, and compare team documents in a browser. The Markdown pages stay on your own server, and one executable serves both the wiki and its web interface.

**[Download InkRill v0.1.0](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/tag/v0.1.0)**. For a first run, choose the archive for your platform below. No source checkout, Go, or Node.js installation is required.

![InkRill showing a fictional trail handbook with a document tree, a route table, and access to version history](assets/readme/inkrill-preview.png)

## Quick start

### 1. Download and verify a package

Choose the archive for your operating system and processor. You need just one package; use the checksum below to verify the download.

| Platform | Package |
| --- | --- |
| macOS Apple silicon | [`inkrill-v0.1.0-darwin-arm64.tar.gz`](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/download/v0.1.0/inkrill-v0.1.0-darwin-arm64.tar.gz) |
| macOS Intel | [`inkrill-v0.1.0-darwin-amd64.tar.gz`](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/download/v0.1.0/inkrill-v0.1.0-darwin-amd64.tar.gz) |
| Linux x86-64 | [`inkrill-v0.1.0-linux-amd64.tar.gz`](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/download/v0.1.0/inkrill-v0.1.0-linux-amd64.tar.gz) |
| Linux ARM64 | [`inkrill-v0.1.0-linux-arm64.tar.gz`](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/download/v0.1.0/inkrill-v0.1.0-linux-arm64.tar.gz) |
| Linux 32-bit x86 | [`inkrill-v0.1.0-linux-386.tar.gz`](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/download/v0.1.0/inkrill-v0.1.0-linux-386.tar.gz) |
| Windows x86-64 | [`inkrill-v0.1.0-windows-amd64.zip`](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/download/v0.1.0/inkrill-v0.1.0-windows-amd64.zip) |

Before extracting, run `shasum -a 256 <filename>` on macOS, `sha256sum <filename>` on Linux, or `Get-FileHash <filename> -Algorithm SHA256` in PowerShell. Compare the result with the entry in [SHA256SUMS](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/download/v0.1.0/SHA256SUMS).

### 2. Start with an empty data directory

Open the extracted directory in a terminal. For a new local trial only, choose the commands for your shell. They generate private credentials and listen only on this computer.

**macOS / Linux**

```sh
export LEAFWIKI_JWT_SECRET="$(openssl rand -hex 32)"
export LEAFWIKI_ADMIN_PASSWORD="$(openssl rand -hex 12)"
printf 'Local test password %s\n' "$LEAFWIKI_ADMIN_PASSWORD"
./inkrill --host 127.0.0.1 --port 8080 --allow-insecure --data-dir ./data
```

<details>
<summary>Windows PowerShell commands</summary>


```powershell
function New-InkRillSecret {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
}

$env:LEAFWIKI_JWT_SECRET = New-InkRillSecret
$env:LEAFWIKI_ADMIN_PASSWORD = New-InkRillSecret
Write-Host "Local test password $env:LEAFWIKI_ADMIN_PASSWORD"
.\inkrill.exe --host 127.0.0.1 --port 8080 --allow-insecure --data-dir ./data
```

</details>

### 3. Write a page and review a change

1. Open the [local wiki](http://127.0.0.1:8080). Sign in as `admin` with the initial password printed in the terminal.
2. Create a page called *Release handoff* in the sidebar. Write “Release on Friday” and save. Change “Friday” to “Thursday” and save again.
3. Open **Version history** beside the page and compare the two saves. You should be able to see exactly which day changed, without restoring either version.

To restart the same wiki, keep the data directory and signing secret; do not rerun the secret-generation commands. The initial admin password is used only to create the first administrator.

## What teams use it for

| Task | Where to start |
| --- | --- |
| Find a document | Navigate the page tree or search titles and text. Administrator, editor, and viewer roles apply across the site. |
| Edit text, tables, and attachments | Use Markdown or visual editing. Type `/` to insert content, adjust table columns, and preview images or videos. Office attachments are available to download. |
| Recover a paragraph | Compare changes in page history and restore the version you want. No site-wide rollback is needed. |
| Import existing Markdown | An administrator can preview the pages and attachments in a Markdown ZIP before importing. To move accounts and settings to another server, use a [full backup](#backup-and-restore) instead. |

**Migration note (v0.1.0):** If your Markdown contains custom nested YAML front matter, keep the originals. Edit a page property on a copy, save it, and check the Markdown on disk. Browser property edits do not guarantee that the nested structure and values are preserved.

## Server deployment

For LAN access, bind InkRill to `127.0.0.1` and use an HTTPS reverse proxy on the same host to provide the LAN hostname. Have the proxy pass `X-Forwarded-Proto: https` and keep account sign-in enabled. Use `--allow-insecure` only for a loopback HTTP trial and omit it on the server. See [`.env.example`](.env.example) and `inkrill --help` for available settings.

### Linux systemd

The Linux archives include `install.sh`. Copy `.env.example` to a private `.env` and set a unique `LEAFWIKI_JWT_SECRET`, `LEAFWIKI_ADMIN_PASSWORD`, and a data directory. Run the command below from a regular Linux account so that the service runs under that account. When installing directly as root, add `--user` with an existing non-root account.

```sh
sudo bash install.sh --non-interactive --env-file .env --version v0.1.0
```

The installer downloads and verifies the binary for your architecture. For offline installation, put the matching raw Linux binary and its `.sha256` file in one directory and add `--release-dir /path/to/release`.

### Upgrade

Download a full-site backup from Settings first. Keep the existing data directory, environment configuration, and signing secret.

- **Linux systemd** uses the target release's `update.sh`. Run `sudo bash update.sh --version v0.1.0` with the desired version. For offline updates, add `--release-dir`. If the updated service fails to start, the script attempts to restore the previous binary.
- **Manual deployment** users can verify and extract the new package, stop the old process, replace the executable, and start it with the existing configuration and data. Confirm the version with `inkrill --version` or `inkrill.exe --version`.

## Backup and restore

A Markdown copy is not a full-site backup: it leaves out accounts and site configuration. Keep snapshot downloads private and store a copy away from the wiki server.

Administrators can create, download, or restore a snapshot in **Settings → Full backup**, or upload a backup ZIP. A restore replaces current content, accounts, and site settings with the snapshot and revokes existing browser sessions. Users sign in again with their restored accounts.

If Settings is unavailable, stop the service and keep a copy of the current data directory. For a new instance, create the target data directory first. Run `./inkrill --data-dir ./data restore-snapshot backup.zip`, adjusting paths as needed. Start the service after the command succeeds. On Windows use `.\inkrill.exe`.

## Build from source

Install the Go and Node.js versions specified in [`go.mod`](https://github.com/Ethereal-Space-one/inkrill-wiki/blob/v0.1.0/go.mod) and [`.nvmrc`](https://github.com/Ethereal-Space-one/inkrill-wiki/blob/v0.1.0/.nvmrc), with npm. Run `make build` from the repository root to produce a native executable with the web interface embedded.

[Release notes](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/tag/v0.1.0) · [Report a problem or share feedback](https://github.com/Ethereal-Space-one/inkrill-wiki/issues)

## Attribution and license

InkRill is based on [LeafWiki](https://github.com/perber/leafwiki) by perber and contributors. [NOTICE](NOTICE) records the upstream revision and copyright, and [LICENSE](LICENSE) preserves the original MIT license. Every platform archive also contains `THIRD_PARTY_NOTICES.txt` and the build record in `BUILD.txt`.
