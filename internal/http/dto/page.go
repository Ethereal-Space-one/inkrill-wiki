// Package dto contains the HTTP response types and mapping functions shared
// across all domain route registrars. It must NOT import internal/wiki to
// avoid circular dependencies.
package dto

import (
	"strings"
	"time"

	"github.com/perber/wiki/internal/core/auth"
	"github.com/perber/wiki/internal/core/markdown"
	"github.com/perber/wiki/internal/core/tree"
)

// NodeMetadata contains authorship and timestamp information for a page node.
type NodeMetadata struct {
	CreatedAt    string `json:"createdAt"`
	UpdatedAt    string `json:"updatedAt"`
	CreatorID    string `json:"creatorId"`
	LastAuthorID string `json:"lastAuthorId"`

	Creator    *UserLabel `json:"creator,omitempty"`
	LastAuthor *UserLabel `json:"lastAuthor,omitempty"`
}

// Node is the HTTP representation of a page tree node.
type Node struct {
	ID       string        `json:"id"`
	Title    string        `json:"title"`
	Slug     string        `json:"slug"`
	Path     string        `json:"path"`
	Version  string        `json:"version"`
	Position int           `json:"position"`
	Kind     tree.NodeKind `json:"kind" swaggertype:"string" enums:"page,section"`
	Children []*Node       `json:"children"`
	Metadata NodeMetadata  `json:"metadata"`
	Pinned   bool          `json:"pinned,omitempty"`
}

// Page is the HTTP representation of a full page (node + content).
type Page struct {
	WelcomeTemplate string `json:"welcomeTemplate,omitempty"`
	*Node
	Content           string             `json:"content"`
	Tags              []string           `json:"tags"`
	Properties        map[string]string  `json:"properties"`
	FrontmatterFields []FrontmatterField `json:"frontmatterFields"`
}

// ToAPIPage converts a tree.Page to its HTTP representation.
func ToAPIPage(p *tree.Page, userResolver *auth.UserResolver) *Page {
	node := ToAPINode(p.PageNode, "", userResolver)
	node.Path = BuildPathFromNode(p.PageNode)
	return &Page{
		Node:              node,
		Content:           p.Content,
		Tags:              []string{},
		Properties:        map[string]string{},
		FrontmatterFields: []FrontmatterField{},
	}
}

// ToAPIPageWithDepth converts a tree.Page with a depth-limited node tree.
func ToAPIPageWithDepth(p *tree.Page, userResolver *auth.UserResolver, depth int) *Page {
	node := ToAPINodeWithDepth(p.PageNode, "", userResolver, depth)
	node.Path = BuildPathFromNode(p.PageNode)
	return &Page{
		Node:              node,
		Content:           p.Content,
		Tags:              []string{},
		Properties:        map[string]string{},
		FrontmatterFields: []FrontmatterField{},
	}
}

// FrontmatterField describes a literal key path in a page's YAML frontmatter.
// Value is text. Editable is false for values the editor cannot safely change.
type FrontmatterField struct {
	Path     []string `json:"path"`
	Type     string   `json:"type" enums:"text,number,boolean,list,object,null,other"`
	Value    string   `json:"value"`
	Editable bool     `json:"editable"`
}

// FrontmatterChange sets or deletes one property. Type and value are required
// for set, and omitted for delete. Value is text even for numbers.
type FrontmatterChange struct {
	Op    string   `json:"op" enums:"set,delete"`
	Path  []string `json:"path"`
	Type  string   `json:"type,omitempty" enums:"text,number,boolean"`
	Value *string  `json:"value,omitempty"`
}

func ToAPIFrontmatterFields(fields []markdown.FrontmatterField) []FrontmatterField {
	out := make([]FrontmatterField, len(fields))
	for i, field := range fields {
		out[i] = FrontmatterField(field)
	}
	return out
}

// BuildPathFromNode builds the slash-separated path string from a node.
func BuildPathFromNode(node *tree.PageNode) string {
	var parts []string
	current := node
	for current != nil && current.Slug != "root" {
		parts = append([]string{current.Slug}, parts...)
		current = current.Parent
	}
	return strings.Join(parts, "/")
}

// ToAPINode recursively converts a tree.PageNode to its HTTP representation.
func ToAPINode(node *tree.PageNode, parentPath string, userResolver *auth.UserResolver) *Node {
	path := node.Slug
	if node.Slug == "root" {
		path = ""
	}
	if node.Slug != "root" && parentPath != "" {
		path = parentPath + "/" + node.Slug
	}

	apiNode := &Node{
		ID:       node.ID,
		Title:    node.Title,
		Slug:     node.Slug,
		Path:     path,
		Version:  node.Version(),
		Position: node.Position,
		Kind:     node.Kind,
		Pinned:   node.Pinned,
		Metadata: NodeMetadata{
			CreatedAt:    node.Metadata.CreatedAt.Format(time.RFC3339),
			UpdatedAt:    node.Metadata.UpdatedAt.Format(time.RFC3339),
			CreatorID:    node.Metadata.CreatorID,
			LastAuthorID: node.Metadata.LastAuthorID,
			Creator:      ResolveUserLabel(userResolver, node.Metadata.CreatorID),
			LastAuthor:   ResolveUserLabel(userResolver, node.Metadata.LastAuthorID),
		},
	}

	for _, child := range node.Children {
		apiNode.Children = append(apiNode.Children, ToAPINode(child, path, userResolver))
	}

	return apiNode
}

// pruneNodeDepth limits the node tree to the given depth.
// depth == 0 → drop all children; depth < 0 → unlimited.
func pruneNodeDepth(n *Node, depth int) {
	if n == nil {
		return
	}
	if depth == 0 {
		n.Children = nil
		return
	}
	if depth < 0 {
		return
	}
	for _, child := range n.Children {
		pruneNodeDepth(child, depth-1)
	}
}

// ToAPINodeWithDepth converts a node with depth limiting.
func ToAPINodeWithDepth(node *tree.PageNode, parentPath string, userResolver *auth.UserResolver, depth int) *Node {
	apiNode := ToAPINode(node, parentPath, userResolver)
	if depth < 0 {
		return apiNode
	}
	pruneNodeDepth(apiNode, depth)
	return apiNode
}
