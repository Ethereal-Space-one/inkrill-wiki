package pages

import (
	"strings"

	"github.com/perber/wiki/internal/core/markdown"
	"github.com/perber/wiki/internal/core/tree"
)

const WelcomeMarkdown = markdown.WelcomeMarkdown

const previousWelcome = `墨溪是自托管的团队 Wiki。文档以 Markdown 文件保存在本机。

## 开始使用

1. 在侧栏创建页面或目录。
2. 打开编辑页，在可视化和 Markdown 模式间切换。可视化模式下输入 **/** 打开格式菜单。
3. 保存后，在右侧历史面板查看差异或恢复版本。

管理员可在设置中导入包含 Markdown 和附件的 ZIP。开启快照后还可在设置中备份整站。

墨溪基于 [LeafWiki](https://github.com/perber/leafwiki) 开发，保留原项目的 MIT 许可。
`

func isOriginalWelcome(p *tree.Page) bool {
	return p.Slug == "welcome-to-inkrill" && p.Title == "欢迎使用墨溪" &&
		p.Kind == tree.NodeKindPage && strings.TrimPrefix(p.CalculatePath(), "/") == p.Slug &&
		p.Metadata.CreatorID == "system" && p.Metadata.LastAuthorID == "system" &&
		strings.TrimSuffix(p.Content, "\n") == strings.TrimSuffix(previousWelcome, "\n")
}
