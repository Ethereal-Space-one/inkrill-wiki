# 墨溪 · InkRill

墨溪是一款自托管 Wiki。文档以 Markdown 存在磁盘上，部署只需要一个 Go 二进制文件。

- 目录树、全文搜索，以及管理员、编辑者和查看者三种站点角色
- Markdown 和可视化双模式、行级格式、撤销与重做、表格和自定义文字颜色
- 图片和视频预览、Office 附件下载
- 在文档右侧查看版本差异、恢复指定版本
- 由管理员审阅并导入 Markdown ZIP，创建和恢复整站备份

## 安装

请选择匹配系统和 CPU 的安装包。v0.1.0 的文件名为 `inkrill-v0.1.0-<系统>-<架构>.tar.gz`，Windows 使用 `.zip`。

| 系统 | 文件名中的系统标识 | 架构 |
| --- | --- | --- |
| macOS | `darwin` | Apple 芯片 `arm64`、Intel `amd64` |
| Linux | `linux` | `amd64`、`arm64`、32 位 x86 `386` |
| Windows | `windows` | `amd64` |

解压前，计算安装包的 SHA-256 并与 `SHA256SUMS` 中同名文件的值核对。macOS 用 `shasum -a 256 <文件名>`，Linux 用 `sha256sum <文件名>`，Windows PowerShell 用 `Get-FileHash <文件名> -Algorithm SHA256`。macOS 和 Linux 解压后运行 `inkrill`，Windows 运行 `inkrill.exe`。

也可用 Go 和 Node.js 从源码构建，工具链版本见源码目录中的 `go.mod` 和 `.nvmrc`。在源码目录运行 `make build`。

### Linux systemd 安装

发行包附带 `install.sh` 和 `.env.example`。用普通账号登录 Linux，将 `.env.example` 复制为私有的 `.env` 并设置 `LEAFWIKI_JWT_SECRET`、`LEAFWIKI_ADMIN_PASSWORD` 和数据目录。通过 `sudo` 安装，服务会使用调用 `sudo` 的普通账号运行。直接使用 root 时，通过 `--user` 指定现有的非 root 服务账号。

```sh
sudo bash install.sh --non-interactive --env-file .env --version v0.1.0
```

安装器会从墨溪的 GitHub Release 下载匹配架构的二进制，并校验同版本的 `.sha256`。本地或离线安装时，把 Linux 裸二进制及其 `.sha256` 放在同一目录，再追加 `--release-dir /path/to/release`。

## 本机试用

在解压或构建后的目录执行以下命令。首次启动时使用空数据目录，终端会显示随机生成的测试密码。

### macOS 和 Linux

```sh
export LEAFWIKI_JWT_SECRET="$(openssl rand -hex 32)"
export LEAFWIKI_ADMIN_PASSWORD="$(openssl rand -hex 12)"
printf '本机测试密码 %s\n' "$LEAFWIKI_ADMIN_PASSWORD"
./inkrill --host 127.0.0.1 --port 8080 --allow-insecure --data-dir ./data
```

### Windows PowerShell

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
.\inkrill.exe --host 127.0.0.1 --port 8080 --allow-insecure --data-dir ./data
```

新建实例默认要求登录。首次用 `admin` 和终端显示的密码登录。继续使用同一实例时保留数据目录和 `LEAFWIKI_JWT_SECRET`。[打开本机 Wiki](http://127.0.0.1:8080)

## 局域网部署

`--allow-insecure` 仅用于本机回环 HTTP 试用。在服务器上保留 `127.0.0.1` 监听，通过同机反向代理提供局域网域名和 HTTPS，由代理设置 `X-Forwarded-Proto: https`。服务启动时去掉 `--allow-insecure`，并继续使用账号登录。已有的 `LEAFWIKI_` 环境变量可继续使用，完整参数见 `inkrill --help`，配置示例见安装包中的 `.env.example`。

## 升级

升级前在管理页创建并下载整站备份。保留原来的数据目录、环境配置和 JWT 密钥。

- Linux systemd 安装可用 **目标版本**随附的脚本执行 `sudo bash update.sh --version v0.1.0`。替换为实际要安装的版本。离线模式同样支持 `--release-dir`。脚本会校验新文件，并在新服务启动失败时尝试恢复原二进制。
- 手动部署时，校验并解压新版本，停止旧进程，替换二进制后用原配置和数据目录启动。用 `inkrill --version` 或 `inkrill.exe --version` 核对版本。

## 整站备份和恢复

管理员在「设置 → 完整备份」创建、下载或恢复快照，也可以上传备份 ZIP 进行恢复。恢复会用备份中的内容、用户和设置替换当前数据。恢复完成后，原有浏览器会话全部失效，用户须用备份中的账号重新登录。

无法使用管理界面时，停止服务并保留当前数据目录的副本。执行 `./inkrill --data-dir ./data restore-snapshot backup.zip` 后重新启动服务。Windows 使用 `.\inkrill.exe`，路径按部署配置替换。

## 源码出处

墨溪基于 perber 与贡献者的 [LeafWiki](https://github.com/perber/leafwiki) 开发。上游基线与版权信息见 [NOTICE](NOTICE)，原始 MIT 许可见 [LICENSE](LICENSE)。

安装包中的 `THIRD_PARTY_NOTICES.txt` 记录随程序分发的依赖、许可声明和源码出处，`BUILD.txt` 记录构建版本及源码提交。
