package pages

import (
	"strings"

	"github.com/perber/wiki/internal/core/tree"
)

// WelcomeMarkdown is seeded on first start. Existing documents are never
// rewritten during startup, including welcome pages edited by their owners.
const WelcomeMarkdown = `墨溪是自托管的团队 Wiki。文档以 Markdown 文件保存在本机。

## 开始使用

在侧栏打开目录中的文档，或点击「搜索知识库」查找标题和正文。在长文中，可以通过本页目录跳到对应章节。

**只读账号** 可以阅读和搜索文档。需要修改内容时，请联系管理员申请编辑权限。

**编辑者** 在启用直接编辑的站点上，点击正文就能输入。选中文字可以调整格式，在空行输入 **/** 可插入内容，粘贴 Markdown 会自动排版。页面名称和正文中的标题可以不同。

页面上方会显示保存状态。开启自动保存后，等到显示「已保存」再离开。关闭自动保存时，改动先留在本机草稿里。启用版本历史后，可以比较历次修改。

**管理员** 可以在设置中导入包含 Markdown 和附件的 ZIP，也可以在启用完整备份后备份整站。

墨溪基于 [LeafWiki](https://github.com/perber/leafwiki) 开发，保留原项目的 MIT 许可。
`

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
