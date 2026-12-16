package restore

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/perber/wiki/internal/core/ignore"
	"github.com/perber/wiki/internal/core/revision"
	"github.com/perber/wiki/internal/core/tree"
)

// stageLegacyHistory runs with writes excluded. Legacy ZIPs omit revisions
// but may rewind the live documents or attachments. Stage retained history
// alongside the restored files so even a later swap failure rolls back both.
// This also supplies a first baseline for an online restore to a new site,
// where there is no cold boot. Trash and other .leafwiki files stay put.
func stageLegacyHistory(live, stage string) error {
	if err := checkHistoryParent(filepath.Join(live, ".leafwiki")); err != nil {
		return err
	}
	// Legacy snapshots may omit a directory entirely. Read that directory
	// from the destination when building the baseline, but never swap it.
	var omitted []string
	for _, name := range []string{"root", "assets"} {
		dest := filepath.Join(stage, name)
		if _, err := os.Lstat(dest); os.IsNotExist(err) {
			if err := stageDirectory(filepath.Join(live, name), dest, name != "root"); err != nil {
				return err
			}
			omitted = append(omitted, dest)
		} else if err != nil {
			return err
		}
	}
	for _, name := range []string{"revisions", "manifests", "blobs"} {
		dir := filepath.Join(".leafwiki", name)
		if err := stageDirectory(filepath.Join(live, dir), filepath.Join(stage, dir), true); err != nil {
			return err
		}
	}

	pages := tree.NewTreeService(stage, tree.NewSlugService(nil))
	pages.SetIgnoreCache(ignore.NewCache(filepath.Join(stage, "root")))
	if err := pages.ReconstructTreeFromFS(); err != nil {
		return err
	}
	if pages.UnreadablePages() != 0 {
		return errors.New("cannot rebuild revisions for unreadable documents")
	}
	if err := revision.NewService(stage, pages, nil).RecordLegacyRestore(); err != nil {
		return err
	}
	for _, path := range omitted {
		if err := os.RemoveAll(path); err != nil {
			return err
		}
	}
	return nil
}

// History blobs are immutable and revision indexes are replaced by rename.
// Prefer hard links on the same filesystem to avoid duplicating potentially
// large objects. Markdown files may be rewritten during reconstruction.
func stageDirectory(src, dst string, link bool) error {
	if _, err := os.Lstat(src); os.IsNotExist(err) {
		return nil
	} else if err != nil {
		return err
	}
	return filepath.WalkDir(src, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		if entry.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		if !entry.Type().IsRegular() || path == src {
			return fmt.Errorf("unexpected entry in retained data: %s", path)
		}
		if link && os.Link(path, target) == nil {
			return nil
		}
		in, err := os.Open(path)
		if err != nil {
			return err
		}
		defer func() { _ = in.Close() }()
		out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0o600)
		if err != nil {
			return err
		}
		_, err = io.Copy(out, in)
		return errors.Join(err, out.Close())
	})
}
