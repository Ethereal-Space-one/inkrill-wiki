# 墨溪 · InkRill

**简体中文** · [English](README.en.md)

**把团队文档留在自己的服务器上，像写文档一样维护 Wiki。**

墨溪是一款自托管 Wiki。团队可以在网页里写作、搜索和回看变更，正文以 Markdown 保存在磁盘上。服务端和网页界面随同一个可执行文件分发。

**[下载最新正式版](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/latest)** · [快速开始](#快速开始) · [服务器部署](#服务器部署) · [备份与恢复](#备份与恢复)

![墨溪中的野径地图示例，左侧为文档树，中央显示路线表格，右侧可打开版本历史](assets/readme/inkrill-preview.png)

## 适合怎样的团队

| 场景 | 可以怎么用 |
| --- | --- |
| 写项目文档 | 用目录树组织内容，按标题或正文搜索；账号可分为管理员、编辑者和查看者。 |
| 编辑格式与附件 | 在 Markdown 和可视化之间切换，用 `/` 或行首菜单应用格式。支持表格行列和列宽调整、自定义文字颜色、撤销与重做。支持图片和视频预览，Word、Excel、PPT 等附件可下载。 |
| 回看一次变更 | 打开「版本历史」，比较差异并恢复指定版本。 |
| 搬入已有资料 | 管理员可以预览 Markdown ZIP 的导入结果，再确认导入文档和附件。 |

## 快速开始

### 1. 下载并核对安装包

在 [最新正式版](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/latest) 下载与你的系统和处理器匹配的文件。以下文件名里的 `vX.Y.Z` 是所选版本号。

| 系统 | 安装包 |
| --- | --- |
| macOS Apple 芯片 | `inkrill-vX.Y.Z-darwin-arm64.tar.gz` |
| macOS Intel | `inkrill-vX.Y.Z-darwin-amd64.tar.gz` |
| Linux x86-64 | `inkrill-vX.Y.Z-linux-amd64.tar.gz` |
| Linux ARM64 | `inkrill-vX.Y.Z-linux-arm64.tar.gz` |
| Linux 32 位 x86 | `inkrill-vX.Y.Z-linux-386.tar.gz` |
| Windows x86-64 | `inkrill-vX.Y.Z-windows-amd64.zip` |

解压前，用 macOS 的 `shasum -a 256 <文件名>`、Linux 的 `sha256sum <文件名>` 或 PowerShell 的 `Get-FileHash <文件名> -Algorithm SHA256` 计算校验值，再与同一版本的 `SHA256SUMS` 中同名文件的值比对。

### 2. 用空数据目录启动

进入解压目录，下列命令会生成本次试用的密钥和初始管理员密码。

**macOS / Linux**

```sh
export LEAFWIKI_JWT_SECRET="$(openssl rand -hex 32)"
export LEAFWIKI_ADMIN_PASSWORD="$(openssl rand -hex 12)"
printf '本机测试密码 %s\n' "$LEAFWIKI_ADMIN_PASSWORD"
./inkrill --host 127.0.0.1 --port 8080 --allow-insecure --data-dir ./data --default-language zh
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
Write-Host "本机测试密码 $env:LEAFWIKI_ADMIN_PASSWORD"
.\inkrill.exe --host 127.0.0.1 --port 8080 --allow-insecure --data-dir ./data --default-language zh
```

### 3. 写一页，再回看一次修改

打开 [http://127.0.0.1:8080](http://127.0.0.1:8080)，用 `admin` 和终端显示的密码登录。在侧栏新建页面，进入可视化编辑，输入 `/` 插入标题或表格。保存后再改一处文字并保存，打开「版本历史」查看这次修改。继续使用此实例时，保留数据目录和 `LEAFWIKI_JWT_SECRET`。

**从 v0.2.0 起：** 首次启用登录且数据目录还没有管理员时，必须提供至少 8 位的初始密码。已有管理员后，可从启动配置中移除 `LEAFWIKI_ADMIN_PASSWORD`，用原数据目录和原 `LEAFWIKI_JWT_SECRET` 重启；登录仍用原账号密码。如果仍在用 v0.1.0，请保留重启所需的初始密码变量。修改该变量不会重置已有账号密码。

## 服务器部署

用于局域网时，将墨溪监听在 `127.0.0.1`，通过同一台服务器上的反向代理提供局域网域名和 HTTPS。让代理转发 `X-Forwarded-Proto: https`，保留账号登录。`--allow-insecure` 只用于本机回环 HTTP 试用，服务器启动命令请省略该参数。配置示例见 [`.env.example`](.env.example)，全部启动参数可运行 `inkrill --help` 查看。

### Linux systemd

Linux 压缩包包含 `install.sh`。复制 `.env.example` 为仅服务用户可读的 `.env`，设置独立的 `LEAFWIKI_JWT_SECRET`、`LEAFWIKI_ADMIN_PASSWORD` 和数据目录。在目标版本的解压目录中用普通账号执行以下命令，systemd 服务以该账号运行。直接使用 root 安装时，追加 `--user` 指定现有的非 root 服务账号。

```sh
target_version="$(sed -n 's/^version=//p' BUILD.txt)"
test -n "$target_version" && sudo bash install.sh --non-interactive --env-file .env --version "$target_version"
```

安装器下载匹配架构的二进制并校验 SHA-256。离线安装时，把 Release 中同版本的 Linux 裸二进制和对应 `.sha256` 放在同一目录，追加 `--release-dir /path/to/release`。

### 升级

先在管理页创建并下载整站备份，保留现有数据目录、环境配置和 JWT 密钥。

- **Linux systemd** 使用目标版本附带的 `update.sh`，在该版本的解压目录读取 `BUILD.txt`，执行下方命令。离线升级同样支持 `--release-dir`。新服务启动失败时，脚本会尝试恢复旧二进制。
- **手动部署** 校验并解压新版本，停止旧进程，替换二进制后用原配置和数据目录启动。用 `inkrill --version` 或 `inkrill.exe --version` 确认版本。

```bash
target_version="$(sed -n 's/^version=//p' BUILD.txt)"
test -n "$target_version" && sudo bash update.sh --version "$target_version"
```

## 查找文档和恢复草稿

点顶栏「搜索知识库」，或按 `⌘⌥P` / `Ctrl+Alt+P`。输入前可选最近访问和收藏，最近访问仅保存在当前标签页。输入后先匹配标题与路径，满两个字符再搜索正文。同名页面可用目录和路径区分。用上下键选择，回车打开，Esc 返回原位置。点「全部结果与筛选」继续在侧栏检索。

在搜索栏输入「报销」可以找到正文里的「申请报销流程」。展开「筛选」，选中目录后，搜索范围包括该目录和所有子页。关键词、标签和属性需要同时满足。属性取自 Markdown 文件顶部的 YAML，例如下面的文档可以按负责人 Alice 或 Bob 找到。

```yaml
---
owner: [Alice, Bob]
status: approved
review_date: 2026-12-14
---
```

属性按值精确匹配，英文区分大小写。全文索引重建期间可以继续使用已有结果，结果可能滞后。首次建索引或升级索引时，如果有页面无法读取，检索会先显示可用的部分。管理员可以修复文件后重试。文档没有可显示的大纲、标记或附件时，「版本历史」移到正文上方。

「刷新列表」只重新读取页面目录。直接在磁盘上修改 Markdown 后，管理员可在目录的「更多操作」中选择「重新扫描文件并重建索引」。启用 Git 备份时，另有「从 Git 拉取并重建索引」操作。拉取失败会停止并提示原因。搜索栏显示最近一次索引重建的时间和失败数量（如有）。

未保存的编辑会暂存在当前浏览器的本地存储中，按站点、账号和页面区分。重新打开编辑器后可恢复草稿，核对后手动保存。遇到他人已保存的新版本时，可比较差异并选择「另存副本」，保留对方的原文档。草稿不会同步到其他设备或站点备份。清除网站数据会删除本地草稿，共用设备请在离开前保存或丢弃草稿。

复制页面时，副本会保留独立的附件。正文中指向本页附件的相对和绝对链接都会随副本更新，原文移入回收站后仍可访问。代码示例和外部链接保持原样。

## 导入与变更确认

ZIP 中的多个文件可能对应同一路径，例如 `My Page.md` 和 `my-page.md`。导入计划会标出冲突，确认前可为普通页面修改路径末段或跳过文件。如需重命名整个目录，请在 ZIP 中调整后重新上传。预览后若有人先创建了目标页，导入不会覆盖它。

历史恢复会核对当前页面版本、最新修订和附件清单。删除目录时会列出页面、附件数量及外部引用。确认后若内容有变，请先检查最新差异或重新确认删除范围。

调用 [API](docs/api/swagger.yaml) 的客户端也需要升级。恢复历史时提交 `version`、`latestRevisionId` 和 `assetManifestHash`。递归删除前先调用 `GET /api/pages/{id}/delete-preview`，将响应中的 `token` 作为 `subtreeToken` 与页面版本一起提交。遇到 HTTP 409 时请重新确认。

## 回收站

升级后删除的页面会进入回收站，管理员可在「设置 → 回收站」将其恢复到原路径。如果原路径已被占用或父目录已不存在，请选择现有父目录和未占用的路径。恢复会保留页面 ID、附件和历史。旧的直接分享链接会失效，新位置仍受所在目录的分享设置影响。手动彻底删除前需要确认。

仅登录的管理员可管理回收站。关闭身份认证时，删除的内容仍会进入回收站，需重新启用认证才能在界面中恢复。

默认保留所有回收站记录。将 `LEAFWIKI_TRASH_RETENTION_DAYS=30` 写入服务环境配置或添加启动参数 `--trash-retention-days=30`，重启后即可按删除时间保留 30 天。可设为 1 至 36500 天，设为 `0` 关闭自动清理。启用后，服务在启动时和此后每 24 小时清理一次过期记录。

清理后无法从回收站恢复。已有备份不受影响，多个修订共享的历史数据块也可能保留。

## 试用实时协作

本分支默认关闭协作。使用本地账号登录的单实例可在启动时加 `--enable-collaboration` 或设置 `LEAFWIKI_ENABLE_COLLABORATION=true`。反向代理需转发同源 WebSocket 升级请求，保留原始主机和协议。匿名访问、关闭登录、请求头代登录和 API 密钥均无法加入。

默认入口是普通文档页上的「实时协作」。如需直接编辑正文，同时启用 `--enable-collaboration --enable-inline-editing`，或在协作已开启时设置 `LEAFWIKI_ENABLE_INLINE_EDITING=true`。两个开关均默认关闭。只关闭后者并重启即可恢复独立协作窗口。

启用阅读即编辑后，打开文档或章节就能直接修改正文或章节介绍。新建、复制和旧的 `/e/` 书签都回到正文页。填写章节介绍后，子页列表仍在下方。

- 协作者改名或移动上级章节时，打开的文档会跟随新路径，地址栏和目录一起更新。手动保存模式下，未提交的内容仍留在本机。长期分享请用「永久链接」。
- 点标题查看完整路径、更新时间、标签和属性。点右侧的展开图标进入专注写作，正文会加宽，导航会暂时收起。按 `Esc` 先关闭菜单或弹窗，再退出专注。常用页面操作保留在右侧的「…」里。
- 选中文字后直接点浮动工具，或按 `Alt+F10` 再用左右方向键选择格式。把鼠标移到段落左侧，或按 `Shift+F10` 操作整段。行首输入 `##`、`-` 或 `>` 再按空格可创建二级标题、列表或引用。输入 `/` 查找命令，也可以用「＋ 格式」添加表格、图片、附件和链接。
- 在正文按 `⌘F` 或 `Ctrl+F` 查找替换。匹配范围限于同一格式的可编辑文字，跳过链接地址、受保护块和跨格式的词组。全部替换后可以一步撤销。
- 右上角的更多菜单提供页面属性、预览、Markdown 原文和正文下载。预览关闭后可继续输入。原文修订只在确认后应用，期间若文档有更新，请先复制你的修改并重新核对。公式和 Mermaid 图表也可以从所在位置查看和定位原文。

- 从 ChatGPT 等应用复制回答后，用 `⌘V` 或 `Ctrl+V` 粘贴。标题、列表、表格和代码会尽量转换成可继续编辑的内容。代码区保留原文。无法安全表示的特殊块可能显示为代码或文本。
- 保留原文可用 `⌘⇧V` 或 `Ctrl+Shift+V`，也可先选「＋ 格式 → 下次粘贴原文」。按 Esc 取消这次选择。粘贴后可点提示中的「撤销」，或按 `⌘Z`、`Ctrl+Z` 一次撤回。
- 点击在线成员列表中的编辑者可定位其光标，点击返回按钮回到原处。点击链接文字可查看目标地址。打开「预览」可查看嵌入内容。只读用户沿用阅读页面，自动接收已保存的正文更新。

管理员和编辑者能输入，查看者可以跟读。默认在停笔约 650 毫秒后自动保存，持续输入时约每 3 秒尝试保存一次。服务端校验版本后写回 Markdown，再向其他成员推送正文。历史沿用站点设置，历史写入失败会提醒提交者。旧文档中的受保护块保留原文，可编辑相邻段落。要改动受保护块，请在「Markdown 原文」中核对并确认。旧编辑器的本机草稿可比较和下载，系统不会自动将它们写入正文。

在账号偏好中关闭自动保存后，页面直接编辑和独立协作窗口中的正文改动留在本机。点击保存按钮或按 `⌘S` / `Ctrl+S` 才会提交。切页、重连和恢复草稿都不会代为提交。若在另一标签页重新开启自动保存，已打开的手动草稿仍需先主动保存一次。

编辑权限变为只读时，未应用的 Markdown 原文和属性会暂存在当前页面，离开或刷新前请先复制。恢复权限后，若账号、文档和版本仍匹配，可选择继续编辑，再确认提交。文档有更新时可复制原输入，手动核对差异。

在线编辑不同段落或同一张表的不同单元格时，能确认互不影响的改动会自动合并。同处冲突、离线期间线上有更新时，自动保存会暂停。逐处选择保留哪份修改，核对合并预览后确认。线上再次变化时需要重新核对。遇到无法安全对齐的结构，请先下载草稿，手动整理后再保存。

未确认的草稿留在当前浏览器，按站点、账号、文档和整站恢复批次隔离。重连后先核对最新版本。恢复入口会跟随其他标签页的撤销操作更新，点击恢复时也会检查草稿是否仍然有效。整站恢复后需要重新登录，恢复前的草稿不会自动带入。升级早期试用版、恢复整站或关闭协作前，请参与者确认已保存或先下载草稿。早期试用版缺少恢复批次的草稿不会在新版中列出。移除开关并重启即可关闭协作，常规编辑仍可用。

## 备份与恢复

管理员可在「设置 → 完整备份」创建、下载或恢复快照，也可上传备份 ZIP。恢复会用备份中的内容、账号和站点设置替换当前数据，并让原有浏览器会话失效。用户须用备份中的账号重新登录。

新格式快照包含文档修订、历史附件和回收站，恢复前会校验文件清单、SHA-256 和修订引用。备份时为空的目录恢复后仍为空。恢复历史版本后，页面会重新读取附件列表。

**从 v0.2.1 或 v0.2.2 升级前**，请停机复制整个数据目录（包括隐藏的 `.leafwiki`），保留旧程序、配置和 JWT 密钥。在独立副本上核对正文、历史对比、附件及恢复后保存。需要回滚时，先保存升级后的数据，再用原程序、配置和升级前的完整副本启动。回滚不会自动带回升级后的写入。

这两版的备份 ZIP 不含修订历史或回收站。旧包恢复到新实例时，历史从恢复后的内容开始。原地恢复会保留已有修订和回收站。若恢复后的正文、属性或附件与最新修订不同，系统会记录一条与恢复结果一致的新修订。

服务器按记录核对同名 ZIP 是否为可打开的普通文件、大小是否一致。异常记录不会推迟启动备份或占用保留份数，也不会自动清理；请在服务器核查。仅有 ZIP、缺少同名 JSON 的记录不能直接按编号恢复。保留原件，先在隔离目录使用下方命令试恢复副本。列表不会校验 ZIP 内容，等长损坏也可能通过，请定期演练恢复。

无法访问管理页时，先停止服务并保留当前数据目录的副本。在新实例上恢复时，先创建目标数据目录。运行 `./inkrill --data-dir ./data restore-snapshot backup.zip`，命令成功后再启动服务。Windows 使用 `.\inkrill.exe`，路径按实际部署替换。

## 从源码构建

按 `go.mod` 和 `.nvmrc` 准备 Go、Node.js 和 npm。在仓库根目录运行 `make build`，生成带内嵌前端的本机可执行文件。

[版本发布说明](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/latest) · [反馈问题和建议](https://github.com/Ethereal-Space-one/inkrill-wiki/issues)

## 源码出处与许可

墨溪基于 perber 与贡献者的 [LeafWiki](https://github.com/perber/leafwiki) 开发。上游基线和版权信息见 [NOTICE](NOTICE)，项目保留 LeafWiki 的原始 [MIT 许可证](LICENSE)。各安装包还包含第三方依赖声明 `THIRD_PARTY_NOTICES.txt` 和构建记录 `BUILD.txt`。
