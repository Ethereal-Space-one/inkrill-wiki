package markdown

import yaml "gopkg.in/yaml.v3"

// preserveRemovedAliases detaches references to anchors about to be overwritten
// (for example, custom properties referencing the previous tags or title).
// Aliases to anchors outside the changed subtree keep their original spelling.
func preserveRemovedAliases(root, removed *yaml.Node) {
	anchors := map[*yaml.Node]struct{}{}
	var collect func(*yaml.Node)
	collect = func(node *yaml.Node) {
		if node.Anchor != "" {
			anchors[node] = struct{}{}
		}
		for _, child := range node.Content {
			collect(child)
		}
	}
	collect(removed)
	if len(anchors) == 0 {
		return
	}
	var detach func(*yaml.Node)
	detach = func(node *yaml.Node) {
		for i, child := range node.Content {
			if child == removed {
				continue
			}
			if _, found := anchors[child.Alias]; child.Kind == yaml.AliasNode && found {
				node.Content[i] = detachedValue(child, anchors)
			} else {
				detach(child)
			}
		}
	}
	detach(root)
}

func detachedValue(node *yaml.Node, removedAnchors map[*yaml.Node]struct{}) *yaml.Node {
	if _, found := removedAnchors[node.Alias]; node.Kind == yaml.AliasNode && found {
		value := detachedValue(node.Alias, removedAnchors)
		value.HeadComment, value.LineComment, value.FootComment = node.HeadComment, node.LineComment, node.FootComment
		return value
	}
	value := *node
	value.Anchor = ""
	if len(node.Content) > 0 {
		value.Content = make([]*yaml.Node, len(node.Content))
		for i, child := range node.Content {
			value.Content[i] = detachedValue(child, removedAnchors)
		}
	}
	return &value
}
