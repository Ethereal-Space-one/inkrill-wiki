# InkRill · 墨溪

[简体中文](README.md) · **English**

**Keep your team's knowledge on your own server and edit it in the browser.**

InkRill is a self-hosted wiki for writing, searching, and revisiting team documents. Pages are stored on disk as Markdown. A single executable ships with the server and web interface.

**[Download latest release](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/latest)** · [Quick start](#quick-start) · [Editing modes](#try-live-collaboration) · [Server deployment](#server-deployment) · [Backup and restore](#backup-and-restore)

**v0.4.3 release candidate** · Use **+** at the start of a paragraph to insert content, or select text to format it or start a discussion. Type `/smartsheet` to work with the same records in a table, board or cards. These tools require [inline editing](#try-live-collaboration). [Download the stable v0.4.2 release](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/tag/v0.4.2).

![Inline editing in a trail handbook in InkRill](assets/readme/inkrill-preview-en.png)

The screenshot shows the candidate with inline editing enabled. With the default settings, open a document and choose **Edit page** to start writing.

## What you can do

| Workflow | InkRill |
| --- | --- |
| Organize project documentation | Use the page tree and full-text search. Assign site-wide administrator, editor, and viewer roles. |
| Edit and attach files | Switch between Markdown and visual editing. Use the `/` menu or the control at the start of a block to apply formatting. Resize table columns, set text colors, and undo or redo edits. Preview images and videos and download Word, Excel, and PowerPoint attachments. |
| Review a change | Compare a selected version with the preceding or current version. Step through text changes, check attachments, and restore a version if needed. |
| Bring over existing documentation | Administrators can preview a Markdown ZIP import before importing pages and attachments. |

## Quick start

### 1. Download and verify a package

Choose the package for your operating system and processor on the [latest release page](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/latest). Replace `vX.Y.Z` below with that release version.

| Platform | Package |
| --- | --- |
| macOS Apple silicon | `inkrill-vX.Y.Z-darwin-arm64.tar.gz` |
| macOS Intel | `inkrill-vX.Y.Z-darwin-amd64.tar.gz` |
| Linux x86-64 | `inkrill-vX.Y.Z-linux-amd64.tar.gz` |
| Linux ARM64 | `inkrill-vX.Y.Z-linux-arm64.tar.gz` |
| Linux 32-bit x86 | `inkrill-vX.Y.Z-linux-386.tar.gz` |
| Windows x86-64 | `inkrill-vX.Y.Z-windows-amd64.zip` |

Before extracting, run `shasum -a 256 <filename>` on macOS, `sha256sum <filename>` on Linux, or `Get-FileHash <filename> -Algorithm SHA256` in PowerShell. Compare the result with the matching filename in that same release’s `SHA256SUMS`.

### 2. Start with an empty data directory

Open the extracted directory in a terminal. These commands generate a signing secret and an initial admin password for the trial.

**macOS / Linux**

```sh
export LEAFWIKI_JWT_SECRET="$(openssl rand -hex 32)"
export LEAFWIKI_ADMIN_PASSWORD="$(openssl rand -hex 12)"
printf 'Local test password %s\n' "$LEAFWIKI_ADMIN_PASSWORD"
./inkrill --host 127.0.0.1 --port 8080 --allow-insecure --data-dir ./data
```

**Windows PowerShell**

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

### 3. Write a page and review a change

Open [http://127.0.0.1:8080](http://127.0.0.1:8080) and sign in as `admin` with the displayed password.

1. Start a new page from the sidebar, enter its name, and choose **Create and open**. The name appears in the tree. You can give the text its own heading.
2. Type `/` in the visual editor to insert a heading or a table. Save, edit a sentence, and save again.
3. Open **Revision History** and select an earlier version to compare it with the current text.

Keep the data directory and `LEAFWIKI_JWT_SECRET` when you restart the same instance.

Starting with v0.2.0, a site with sign-in enabled and no administrator requires an initial password of at least 8 characters. Once an administrator exists, remove `LEAFWIKI_ADMIN_PASSWORD` from the service configuration if desired. Restart with the same data directory and JWT secret, and sign in with the existing credentials. If you still run v0.1.0, keep the initial password configured for restarts. Changing the startup variable does not reset account credentials.

## Server deployment

For LAN access, bind InkRill to `127.0.0.1` and use an HTTPS reverse proxy on the same host to provide the LAN hostname. Have the proxy pass `X-Forwarded-Proto: https` and keep account sign-in enabled. Use `--allow-insecure` only for a loopback HTTP trial and omit it on the server. See [`.env.example`](.env.example) and `inkrill --help` for available settings.

### Linux systemd

The Linux archives include `install.sh`. The command below downloads a published release. For a candidate, run the extracted executable directly or use the offline files described below. Copy `.env.example` to a private `.env` and set a unique `LEAFWIKI_JWT_SECRET`, `LEAFWIKI_ADMIN_PASSWORD`, and a data directory. From the extracted target release directory, run the command below as a regular Linux user so that the service runs under that account. When installing directly as root, add `--user` with an existing non-root account.

```sh
target_version="$(sed -n 's/^version=//p' BUILD.txt)"
test -n "$target_version" && sudo bash install.sh --non-interactive --env-file .env --version "$target_version"
```

The installer downloads and verifies the binary for your architecture. For offline installation, put the matching raw Linux binary and its `.sha256` file in one directory and add `--release-dir /path/to/release`.

### Upgrade

Test the upgrade from v0.4.2 to the v0.4.3 candidate on an isolated copy. Keep your configuration to retain your editing mode. Collaboration and inline editing both default to off. Reload open tabs and check sign-in, permissions, search, content, history and attachments. Save an edit. If inline editing is enabled, try commenting on a test page and reopening a smart table.

Ask everyone to save their work or keep a separate copy of their drafts. Site backups exclude browser drafts. Create and download a snapshot under **Settings → Site management → Full Backup**, then stop the service and copy the entire data directory, including the hidden `.leafwiki` folder. Keep the old binary, configuration and keys. Before rolling back, follow the key rotation steps in [Backup and restore](#backup-and-restore).

- **Linux systemd** uses the target release's `update.sh`. For a published version, run the command below from its extracted directory. For a local upgrade, add `--release-dir` and the directory containing the matching standalone Linux binary and checksum. If the updated service fails to start, the script attempts to restore the previous binary.
- **Manual deployment** users can verify and extract the new package, stop the old process, replace the executable, and start it with the existing configuration and data. Confirm the version with `inkrill --version` or `inkrill.exe --version`.

```bash
target_version="$(sed -n 's/^version=//p' BUILD.txt)"
test -n "$target_version" && sudo bash update.sh --version "$target_version"
```

## Search and draft recovery

Choose **Search knowledge base** in the sidebar or press `⌘⌥P` / `Ctrl+Alt+P`. When the sidebar is closed, search moves to the top bar. Choose **Locate current page** in the tree to reveal the page without moving your reading position.

Recent pages and favorites appear before you type. Recent pages stay in the current tab. Titles and paths match immediately, and content search starts at two characters. Use the path to distinguish pages with the same name. Select with the arrow keys, press Enter to open or Esc to return. Choose **All results and filters** to continue in the sidebar.

A two-character search such as `报销` also finds `申请报销流程` in the body. Open a result to jump to the highlighted passage. If the visible text has no match, the page explains why. Use your browser’s Back button to pick up where you left off in the filtered results. An imported tag such as `Design,Research` stays a single filter when you select it and then reload or return to the results.

Use **Filters** to restrict results to a section and its descendants. Pages must match the query, all selected tags and each property filter. For example, either Alice or Bob matches the owner of a page with this YAML frontmatter.

```yaml
---
owner: [Alice, Bob]
status: approved
review_date: 2026-12-14
---
```

Property values match exactly and are case-sensitive. Previous full-text results remain available during a rebuild and may be out of date. During an initial build or an index upgrade, search can return partial results if some pages cannot be read. Administrators can fix the files and retry. On pages without a visible outline, highlights or attachments, **Revision History** appears above the article.

**Refresh list** only reloads the page tree. After editing Markdown files on disk, an administrator can open the page tree menu and select **Rescan files and rebuild index**. With Git backup enabled, **Pull from Git and rebuild index** is a separate action. If the pull fails, the scan stops and an error is shown. Search shows when the last index rebuild finished and how many pages failed, if any.

The browser tries to save drafts by site, account, and page. Reopen the editor to preview a draft before restoring it. In the standard editor, if someone else has saved changes, compare the versions and use **Save as copy** to keep their document intact.

Local drafts do not sync across devices and are excluded from server backups. If browser storage is full or unavailable, your latest edits may exist only in this tab. Save, download or copy your work before reloading, closing the tab or clearing site data.

A page copy has its own attachments. Relative and absolute links to the source page’s attachments point to the copies, so they keep working after you move the original to the trash. Code examples and external links stay unchanged. If the saved page starts with a plain level-one heading matching the page name, you can choose to update that heading to the new name when copying the page.

## Import and confirmation checks

ZIP entries such as `My Page.md` and `my-page.md` can map to the same path. Resolve these conflicts in the import plan by changing a page slug or skipping a file. To rename a whole folder, update the ZIP and upload it again. If someone creates the target page after the preview, the import will leave it intact.

Before restoring a version, review changes to text, properties, and attachments. InkRill checks the page version, latest revision, and attachment manifest. Restoring keeps the current page path and parent. A folder deletion preview shows the number of affected pages and attachments and any links from outside the folder. If the content changes, review the latest differences or refresh the deletion preview before confirming again.

[API clients](https://github.com/Ethereal-Space-one/inkrill-wiki/blob/v0.4.2/docs/api/swagger.yaml) must send `version`, `latestRevisionId` and `assetManifestHash` when restoring a revision. Before recursive deletion, call `GET /api/pages/{id}/delete-preview` and send the returned `token` as `subtreeToken` alongside the page version. Ask for confirmation again after an HTTP 409.

## Trash

Administrators can search **Settings → Site management → Trash** by title, original path, or the username or ID of the person who deleted the page. Restore a page to its original path or choose an available path under an existing parent if the original is unavailable. Restoring preserves page IDs, attachments, and history. Old direct share links expire. Sharing settings on the destination folder still apply. Manual permanent deletion requires confirmation.

Only signed-in administrators can manage Trash. If authentication is disabled, deleted content still goes to Trash. Enable authentication to restore it in the UI.

By default, items stay in Trash indefinitely. To keep items for 30 days from deletion, set `LEAFWIKI_TRASH_RETENTION_DAYS=30` in the service environment or pass `--trash-retention-days=30` and restart the service. Choose 1 to 36500 days, or `0` to disable automatic purging. When enabled, the service purges expired items at startup and every 24 hours thereafter.

Purged items can no longer be restored from Trash. Existing backups remain unchanged, and history data shared by multiple revisions may remain on disk.

## Try live collaboration

| Mode | Flags to add at startup | How to start writing |
| --- | --- | --- |
| Standard editor (default) | None | Open a page and choose **Edit page** |
| Separate collaboration window | `--enable-collaboration` | Choose **Collaborate** on the page |
| Inline editing | `--enable-collaboration --enable-inline-editing` | Click in the page body or section introduction |

Alternatively, set `LEAFWIKI_ENABLE_COLLABORATION=true` for collaboration and add `LEAFWIKI_ENABLE_INLINE_EDITING=true` for inline editing. Both settings default to off. Save or download drafts before switching modes, then restart the service with the new settings.

Collaboration requires a single instance and signed-in local accounts. Forward same-origin WebSocket upgrades through the reverse proxy, preserving the host and scheme. Anonymous access, disabled authentication, header-based sign-in and API keys cannot join.

With inline editing enabled, click in the page body or section introduction to type. On a new page, **Create and open** places the cursor in the body. Copies and old `/e/` bookmarks also open in the reading layout. Child pages stay visible below a section introduction.

### Pages and paragraphs

- When a collaborator renames the page or moves a parent section, the address bar and page tree follow the open document. Edits in manual save mode stay local. Use a permalink for long-term sharing.
- Click the page name for the full path, last update, tags, and properties. Choose **Focus view** to widen the document and temporarily hide navigation. Page actions remain under **…**. Press `Esc` to close an open menu or dialog, then again to exit focus view.
- Hover by the start of a paragraph and click **+** to format the block or insert content. On touch screens, tap the paragraph to reveal **+**. Press `Shift+F10` for block actions or type `/` in an empty paragraph to find a command. Selecting an active format again removes it when doing so is safe for nested items and checked tasks.
- Select text to reveal a floating toolbar for formatting, links and comments. Press `Alt+F10` to navigate the tools with the arrow keys or open the full menu at a caret. Press `Esc` to return to the document. The block menu also provides undo, redo, file management and one-time plain-text paste.
- Select text and press `⌘U` or `Ctrl+U` to toggle underline. Align top-level paragraphs and headings left, center or right. Table columns have separate alignment controls.
- The block menu inserts images and attachments below a populated paragraph or in place of an empty one. Tables can also be inserted above a paragraph. Click in a table to access row, column, alignment and width controls. Type `##`, `-` or `>` followed by a space to start a heading, list or quote.

### Layout, media and diagrams

- Add a divider, callout, toggle block, status, emoji or date from the block menu. Type `/divider`, `/callout`, `/toggle`, `/status`, `/emoji` or `/date` in an empty paragraph to find the same tools. Click a date or status to edit it or convert it back to plain text.
- Use **+** or type `/columns` in an empty paragraph to create two or three columns of cards. Changing the column count preserves the order, and narrow screens stack the cards. Type `/subpages` to list the current page’s direct children visible to the reader. Removing the list keeps those pages.
- Type `/carousel` or `/video` to upload files or pick this page’s attachments. Swipe through images, reorder or replace them, or show them all. Download the original if a video cannot play. Canceling insertion or removing a reference preserves the uploaded files in the attachment manager. Closing the carousel dialog stops queued uploads.
- Open **Equations and diagrams** from the paragraph's **+** menu or type `/equation` on a blank line. Preview TeX inline at the caret in a regular paragraph or in a separate block. Use the pencil to edit multiple formulas and surrounding text. Removing the last inline formula returns the paragraph to normal editing. If an unsupported reference prevents a safe edit, review the Markdown source and make the change there.
- Use `/mindmap` to organize topics or `/flowchart` to edit nodes, connections, and layout direction. Both use Mermaid code with an InkRill comment. Use `/mermaid` for live source previews. Custom Mermaid diagrams keep their source editor.
- `/plantuml` renders a subset of PlantUML sequence diagrams locally, including participants, aliases, messages, numbering, and single-line notes. Other diagram types, includes, and preprocessor directives remain available as source with an explanation. No external PlantUML service is used.
- InkRill uses `<u>` for underline, a trailing comment such as `<!-- inkrill:align=center -->` for center or right alignment, and `:::` directives for callouts and toggles. Dates and status labels are readable Markdown links with reserved fragments such as `#inkrill-date-2027-01-08` and `#inkrill-status-blue`. Other Markdown readers may display these styles differently.

### Smart tables

- Choose **Smart table** from the paragraph **+** menu or type `/smartsheet`. Click a cell to edit data or the pencil to manage text, number, date, single-select and checkbox fields. Save filters and sort rules for grid, board and card views. Header sorting and searches apply only to your current view.
- Admins and editors can apply changes to the document. In manual save mode, save the document too. Edits to different cells can merge automatically. Choose between competing values for the same cell, or compare both tables if someone deleted a row another person edited. After interrupted editing, reopen the page in the same tab to download a retained draft.
- Signed-in readers can also export all matching rows across pages as CSV or the entire table and its views as JSON. Tables live in `inkrill-smartsheet` fenced blocks in Markdown. Each supports up to 30 fields, 1,000 rows, 12 views and 1 MiB. Anyone who can read the page has access to all rows, including filtered ones. Review hidden data before sharing.

### Comments and notifications

- Select text, choose **Add comment** and type `@` to pick a member to notify. Open **Comments** in the page header to locate the quote, reply, resolve or reopen a thread. The quote stays visible even if it disappears from the page or becomes ambiguous. In manual save mode, save the document before commenting.
- If someone replies, resolves or reopens a discussion while you are writing, review the latest thread before sending. After a session interruption, sign back in with the same account and reopen the page in the same tab to copy any retained text from **Comments**. InkRill never sends this text automatically. Choose the members to notify again.
- Admins and editors can participate. Signed-in viewers can read discussions. All local accounts with page access can see comments, including mentions. The bell opens your personal in-app notifications. Full-site backups include `comments.db`. Document revisions, public shares, page copies and Git document backups exclude discussions.

### Find, paste and preview

- Press `⌘F` or `Ctrl+F` in the body to find and replace. Matches stay within a single run of editable text. They skip link destinations, protected blocks and phrases spanning different styles. Undo a batch replacement in one step.
- The top-right menu offers **Name and properties**, **Preview**, **Markdown source**, and a download of the current body. Close the preview to resume typing. You can jump to the source of an equation or Mermaid diagram from its block. Apply source corrections explicitly. If the document changes while the source is open, copy your edits and check them against the new version.
- Use `Cmd+V` or `Ctrl+V` to paste responses from ChatGPT and similar apps. Supported headings, lists, tables, and code become editable blocks. Code preserves literal text. Unsupported blocks may appear as code or plain text.
- If InkRill detects merged cells, it asks before converting the table to Markdown. Each merged value goes in the top-left cell, with the others left blank. Line breaks stay intact. Text styles and link destinations are removed. Attach the original spreadsheet to keep its layout.
- Use `Cmd+Shift+V` or `Ctrl+Shift+V` for literal text, or choose **+ → Paste as plain text once**. Escape cancels this choice. Click **Undo** in the paste notification or press `Cmd+Z` or `Ctrl+Z` once to undo the entire paste.
- Choose a writer in the participant list to jump to their active cursor and use the return button to go back. Click link text to reveal its destination. Choose **Preview** to read embeds. Viewers keep the reading layout and receive confirmed updates automatically.

### Saving and resolving conflicts

Editors and administrators can write. Viewers can follow live. By default, changes save after about 650 ms of inactivity or every three seconds during continuous typing. The server checks the version and writes Markdown before broadcasting the result. History follows the site settings. The writer sees a warning if recording a revision fails. Edit around protected Markdown blocks without changing their source. To change protected blocks, review and confirm the edits in **Markdown source**. You can compare and download local drafts from the old editor. They never overwrite the shared page automatically.

Turn off auto-save in your account preferences to keep body edits local in both the reading layout and the collaboration window. Click **Save** or press `⌘S` / `Ctrl+S` to share them. Navigating, reconnecting or recovering a draft will leave the edits local. If you turn auto-save back on in another tab, save the existing draft manually once to resume automatic saves.

If you lose edit access, the current page keeps unapplied Markdown and property edits in memory. Copy them before leaving or reloading. Once access returns, you can resume editing and confirm the changes if the account, document and version still match. If the document has changed, copy your input and compare it with the latest version. Draft recovery also rechecks the local record in case another tab has withdrawn or replaced it. If another window changes the target of a diagram or status edit, copy your unsent text from the open dialog before reopening the latest block.

Independent edits to separate paragraphs, different parts of one paragraph, or separate table cells can merge automatically while online. If two writers edit the same number or a series of incoming changes conflicts with a pending edit, saving pauses. Choose which changes to keep and check the preview before confirming. Review again if the server version changes. If the structure is ambiguous, download your draft and reconcile the changes manually.

Unconfirmed drafts stay in this browser, scoped by site, account, page and site restore generation. Reconnecting checks the latest version first. After a site restore, sign in again. Earlier drafts remain separate. Before upgrading an experimental build, restoring a site or disabling collaboration, ask participants to confirm saves or download drafts. Older drafts without a restore generation and early smart table drafts without a site path will no longer appear. To turn collaboration off, remove the flag and restart. Regular editing remains available.

## Backup and restore

Open settings from your avatar. The desktop settings sidebar stays visible independently of the document tree. On narrow screens, use the top menu. **Personal** settings apply to your account. Administrators also have access to **Site management**.

- **Git Content Backup** saves pages and attachments. It is off by default. Set `LEAFWIKI_GIT_BACKUP=true` on the server and leave `LEAFWIKI_GIT_BACKUP_REMOTE` empty for local backups. To push to your own repository, configure an SSH or HTTP(S) remote and its credentials. Choose the branch with `LEAFWIKI_GIT_BACKUP_BRANCH` (default `main`). Verify the repository and branch before syncing. If the configuration fails to load, refresh and try again.
- **Full Backup** also covers accounts, two-factor authentication data, revisions, historical attachments, trash, site settings, comments and in-app notifications. Keep backup ZIPs private. Administrators can create, download, restore or upload snapshots in **Settings → Site management → Full Backup**. Wait for the current job to finish, then check the backup time and file.

A full restore replaces current content, accounts and site settings with the snapshot and revokes existing browser sessions. Sign in again with a restored account.

InkRill creates the comments database at startup even when collaboration is disabled. **Restoring an older snapshot without `comments.db` clears current comments and notifications**, even on pages with the same paths. Keep a separate full backup of the current site first. Restoring a single page revision brings back its smart tables and leaves discussions separate.

Format 2 snapshots, introduced in v0.3.0, include revisions, historical attachments and trash. Restore checks the inventory, SHA-256 hashes and revision references before swapping files. Empty directories are restored as empty. Restoring a page revision refreshes the attachment list.

**Rehearse the upgrade and rollback on an isolated copy.** Check sign-in, search, page content, revision comparisons, attachments, and trash. Verify that you can save changes after a restore.

To roll back, isolate the service and stop it. Set aside the entire upgraded data directory so you can review and migrate later edits separately. Do not point the old binary at upgraded data.

**Rotate the JWT signing secret before starting the rollback instance.** A full directory copy includes the sessions active at backup time. Reusing the secret can reactivate them. Configure a new `LEAFWIKI_JWT_SECRET` for the isolated rollback instance. Keep the original `LEAFWIKI_TOTP_ENCRYPTION_KEY` if two-factor authentication is in use. Start the old binary with a complete copy of the pre-upgrade directory. Before reopening access, verify that old sessions cannot read or refresh, users can sign in again, and roles are correct.

Backup ZIPs from v0.2.1 and v0.2.2 omit revisions and trash. On a fresh instance, history starts with the restored content. An in-place restore retains existing revisions and trash. If the restored body, metadata or attachments differ from the latest revision, InkRill records a new revision matching the restored page.

The server checks that the matching ZIP is a regular file it can open and that its size matches the record. Flagged records neither defer startup backups nor count toward retention and are not auto-deleted. Inspect them on the server. A ZIP without its JSON sidecar cannot be restored by ID. Preserve the original and use the offline command below on a copy in an isolated directory. A size check cannot detect same-length corruption. Test recovery regularly.

If Settings is unavailable, stop the service and keep a copy of the current data directory. For a new instance, create the target data directory first. Run `./inkrill --data-dir ./data restore-snapshot backup.zip`, adjusting paths as needed. Start the service after the command succeeds. On Windows use `.\inkrill.exe`.

## Build from source

Install the Go and Node.js versions specified in `go.mod` and `.nvmrc`, with npm. Run `make build` from the repository root to produce a native executable with the web interface embedded.

[Release notes](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/latest) · [Report a problem or share feedback](https://github.com/Ethereal-Space-one/inkrill-wiki/issues)

## Attribution and license

InkRill is based on [LeafWiki](https://github.com/perber/leafwiki) by perber and contributors. [NOTICE](NOTICE) records the upstream revision and copyright, and [LICENSE](LICENSE) preserves the original MIT license. Every platform archive also contains `THIRD_PARTY_NOTICES.txt` and the build record in `BUILD.txt`.
