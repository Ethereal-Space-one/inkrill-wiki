# 墨溪 · InkRill

**简体中文** · [English](README.en.md)

团队在浏览器里写文档、搜索和比较修改；页面正文以 Markdown 留在自己的服务器上。一个可执行文件同时提供服务端和网页界面。

**[下载墨溪 v0.1.0](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/tag/v0.1.0)**。第一次试用，选下方对应系统的压缩包，不需要下载源码或安装 Go、Node.js。

![墨溪中的野径地图示例，左侧为文档树，中央显示路线表格，右侧可打开版本历史](assets/readme/inkrill-preview.png)

## 快速开始

### 1. 下载并核对安装包

先选系统和处理器。普通试用只需一个压缩包；下面的校验文件用于核对下载是否完整。

| 系统 | 安装包 |
| --- | --- |
| macOS Apple 芯片 | [`inkrill-v0.1.0-darwin-arm64.tar.gz`](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/download/v0.1.0/inkrill-v0.1.0-darwin-arm64.tar.gz) |
| macOS Intel | [`inkrill-v0.1.0-darwin-amd64.tar.gz`](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/download/v0.1.0/inkrill-v0.1.0-darwin-amd64.tar.gz) |
| Linux x86-64 | [`inkrill-v0.1.0-linux-amd64.tar.gz`](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/download/v0.1.0/inkrill-v0.1.0-linux-amd64.tar.gz) |
| Linux ARM64 | [`inkrill-v0.1.0-linux-arm64.tar.gz`](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/download/v0.1.0/inkrill-v0.1.0-linux-arm64.tar.gz) |
| Linux 32 位 x86 | [`inkrill-v0.1.0-linux-386.tar.gz`](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/download/v0.1.0/inkrill-v0.1.0-linux-386.tar.gz) |
| Windows x86-64 | [`inkrill-v0.1.0-windows-amd64.zip`](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/download/v0.1.0/inkrill-v0.1.0-windows-amd64.zip) |

解压前，用 macOS 的 `shasum -a 256 <文件名>`、Linux 的 `sha256sum <文件名>` 或 PowerShell 的 `Get-FileHash <文件名> -Algorithm SHA256` 计算校验值，再与 [SHA256SUMS](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/download/v0.1.0/SHA256SUMS) 中同名文件的值比对。

### 2. 用空数据目录启动

进入解压目录，按终端类型选一组命令。以下命令只用于首次本机试用：它们生成独立的管理员密码和签名密钥，服务仅监听本机。

**macOS / Linux**

```sh
export LEAFWIKI_JWT_SECRET="$(openssl rand -hex 32)"
export LEAFWIKI_ADMIN_PASSWORD="$(openssl rand -hex 12)"
printf '本机测试密码 %s\n' "$LEAFWIKI_ADMIN_PASSWORD"
./inkrill --host 127.0.0.1 --port 8080 --allow-insecure --data-dir ./data --default-language zh
```

<details>
<summary>Windows PowerShell 命令</summary>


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

</details>

### 3. 写一页，再回看一次修改

1. 打开 [本机 Wiki](http://127.0.0.1:8080)，用 `admin` 和刚才显示的初始密码登录。
2. 在侧栏新建《值班交接》，正文写「周五发布」并保存。把「周五」改成「周四」，再保存一次。
3. 展开文档右侧的**版本历史**，比较两次保存，确认日期从「周五」变成「周四」。这就是一次完整的写作与复查，不必真的回滚页面。

下次启动同一个 Wiki 时，沿用原数据目录和签名密钥，不要重新执行随机生成密钥的步骤。初始管理员密码仅在首次创建管理员时使用。

## 团队用它做什么

| 想做的事 | 从哪里开始 |
| --- | --- |
| 找到一份文档 | 从目录树进入，或按标题、正文搜索。管理员、编辑者和查看者的角色作用于整个站点。 |
| 编辑图文和表格 | 用 Markdown 或可视化编辑器；输入 `/` 插入内容，调整表格列宽，预览图片和视频。Office 附件可下载。 |
| 恢复被改掉的一段话 | 在单页的版本历史里比较修改，确认后恢复指定版本，不必还原整个站点。 |
| 搬入已有 Markdown | 管理员先预览 Markdown ZIP 将导入的页面和附件，再确认导入。换服务器要保留账号和设置时，用[整站备份](#备份与恢复)，不是文档导入。 |

**迁移提示（v0.1.0）：** 如果 Markdown 的 YAML 头部包含自定义嵌套字段，请保留原件，先在副本上编辑一个页面属性并保存，再核对磁盘上的 Markdown。网页属性编辑不保证保留原有的嵌套结构和值。

## 服务器部署

用于局域网时，将墨溪监听在 `127.0.0.1`，通过同一台服务器上的反向代理提供局域网域名和 HTTPS。让代理转发 `X-Forwarded-Proto: https`，保留账号登录。`--allow-insecure` 只用于本机回环 HTTP 试用，服务器启动命令请省略该参数。配置示例见 [`.env.example`](.env.example)，全部启动参数可运行 `inkrill --help` 查看。

### Linux systemd

Linux 压缩包包含 `install.sh`。复制 `.env.example` 为仅服务用户可读的 `.env`，设置独立的 `LEAFWIKI_JWT_SECRET`、`LEAFWIKI_ADMIN_PASSWORD` 和数据目录。用普通账号执行以下命令，systemd 服务以该账号运行。直接使用 root 安装时，追加 `--user` 指定现有的非 root 服务账号。

```sh
sudo bash install.sh --non-interactive --env-file .env --version v0.1.0
```

安装器下载匹配架构的二进制并校验 SHA-256。离线安装时，把 Release 中同版本的 Linux 裸二进制和对应 `.sha256` 放在同一目录，追加 `--release-dir /path/to/release`。

### 升级

先在管理页创建并下载整站备份，保留现有数据目录、环境配置和 JWT 密钥。

- **Linux systemd** 使用目标版本附带的 `update.sh`，执行 `sudo bash update.sh --version v0.1.0`，版本号按需替换。离线升级同样支持 `--release-dir`。新服务启动失败时，脚本会尝试恢复旧二进制。
- **手动部署** 校验并解压新版本，停止旧进程，替换二进制后用原配置和数据目录启动。用 `inkrill --version` 或 `inkrill.exe --version` 确认版本。

## 备份与恢复

只复制 Markdown 正文无法恢复账号和站点配置。完整备份含账号数据，下载后应私密保管，并在服务器之外留一份。

管理员可在「设置 → 完整备份」创建、下载或恢复快照，也可上传备份 ZIP。恢复会用备份中的内容、账号和站点设置替换当前数据，并让原有浏览器会话失效。用户须用备份中的账号重新登录。

无法访问管理页时，先停止服务并保留当前数据目录的副本。在新实例上恢复时，先创建目标数据目录。运行 `./inkrill --data-dir ./data restore-snapshot backup.zip`，命令成功后再启动服务。Windows 使用 `.\inkrill.exe`，路径按实际部署替换。

## 从源码构建

按 [`go.mod`](https://github.com/Ethereal-Space-one/inkrill-wiki/blob/v0.1.0/go.mod) 和 [`.nvmrc`](https://github.com/Ethereal-Space-one/inkrill-wiki/blob/v0.1.0/.nvmrc) 准备 Go、Node.js 和 npm。在仓库根目录运行 `make build`，生成带内嵌前端的本机可执行文件。

[版本发布说明](https://github.com/Ethereal-Space-one/inkrill-wiki/releases/tag/v0.1.0) · [反馈问题和建议](https://github.com/Ethereal-Space-one/inkrill-wiki/issues)

## 源码出处与许可

墨溪基于 perber 与贡献者的 [LeafWiki](https://github.com/perber/leafwiki) 开发。上游基线和版权信息见 [NOTICE](NOTICE)，项目保留 LeafWiki 的原始 [MIT 许可证](LICENSE)。各安装包还包含第三方依赖声明 `THIRD_PARTY_NOTICES.txt` 和构建记录 `BUILD.txt`。
