package tree

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"strings"
)

// DeletePreview binds a recursive confirmation to the exact files at risk,
// including same-name attachment replacements and edits outside the web UI.
type DeletePreview struct {
	Token  string `json:"token"`
	Pages  int    `json:"pages"`
	Assets int    `json:"assets"`
}

// PreviewDeletion is called under ContentLock by the mutation use case.
// Walk the physical folder too: even unindexed files go away with a section.
func (t *TreeService) PreviewDeletion(id string) (DeletePreview, error) {
	t.mu.RLock()
	defer t.mu.RUnlock()
	var preview DeletePreview
	node := t.getNodeByIDLocked(id)
	if node == nil || node == t.tree {
		return preview, ErrPageNotFound
	}
	root, err := os.OpenRoot(t.storageDir)
	if err != nil {
		return preview, err
	}
	defer func() { _ = root.Close() }()
	h := sha256.New()
	writeString(h, node.Hash())
	walk := func(rel string, assets bool) error {
		if _, err := root.Lstat(rel); err != nil {
			if assets && errors.Is(err, fs.ErrNotExist) {
				return nil
			}
			return err
		}
		return fs.WalkDir(root.FS(), rel, func(path string, entry fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			writeString(h, path)
			if entry.IsDir() {
				writeString(h, "dir")
				return nil
			}
			if !entry.Type().IsRegular() {
				return fmt.Errorf("%w: unsupported file in delete scope", ErrInvalidOperation)
			}
			f, err := root.Open(path)
			if err != nil {
				return err
			}
			sum := sha256.New()
			_, err = io.Copy(sum, f)
			_ = f.Close()
			if err != nil {
				return err
			}
			writeString(h, string(sum.Sum(nil)))
			if assets {
				preview.Assets++
			}
			return nil
		})
	}
	path := GeneratePathFromPageNode(node)
	if node.Kind == NodeKindPage {
		path += ".md"
	}
	if err := walk(path, false); err != nil {
		return preview, err
	}
	var visit func(*PageNode) error
	visit = func(n *PageNode) error {
		if n.ID == "" || n.ID == "." || n.ID == ".." || strings.ContainsAny(n.ID, `/\`) {
			return ErrInvalidOperation
		}
		preview.Pages++
		if err := walk("assets/"+n.ID, true); err != nil {
			return err
		}
		for _, c := range n.Children {
			if err := visit(c); err != nil {
				return err
			}
		}
		return nil
	}
	if err := visit(node); err != nil {
		return preview, err
	}
	preview.Token = hex.EncodeToString(h.Sum(nil))
	return preview, nil
}
