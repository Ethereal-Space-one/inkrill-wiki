# 墨溪 · InkRill

墨溪是一款自托管 Wiki。文档以 Markdown 存在磁盘上，部署只需要一个 Go 二进制文件。

- 目录树、全文搜索，以及管理员、编辑者和查看者三种站点角色
- Markdown 和可视化双模式、行级格式、撤销与重做、表格和自定义文字颜色
- 图片和视频预览、Office 附件下载
- 在右侧查看版本差异和恢复历史，由管理员导入标准 Markdown ZIP、备份及恢复整站

## 本机运行

安装 Go 和 Node.js。工具链版本见 [go.mod](go.mod) 和 [.nvmrc](.nvmrc)。

```sh
make build
export LEAFWIKI_JWT_SECRET="$(openssl rand -hex 32)"
export LEAFWIKI_ADMIN_PASSWORD="$(openssl rand -hex 12)"
./inkrill --host 127.0.0.1 --port 8080 --allow-insecure --data-dir ./data
```

访问 [本机 Wiki](http://127.0.0.1:8080)，用 `admin` 和上面设置的 `LEAFWIKI_ADMIN_PASSWORD` 登录。查看生成的本机测试密码可运行 `printf '%s\n' "$LEAFWIKI_ADMIN_PASSWORD"`。

整站快照在管理设置中操作。选项见 `./inkrill --help`。运行时兼容 LeafWiki 的环境变量和 Markdown 元数据。

## 源码出处

墨溪基于 perber 与贡献者的 [LeafWiki](https://github.com/perber/leafwiki) 开发。上游基线与版权信息见 [NOTICE](NOTICE)，原始 MIT 许可见 [LICENSE](LICENSE)。
