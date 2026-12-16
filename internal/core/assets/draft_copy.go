package assets

import (
	"errors"
	"io"
	"io/fs"
	"os"

	"github.com/perber/wiki/internal/core/tree"
)

// CopyDraftAssets copies the page's flat attachment directory under the
// content lock. A page's version does not change on an asset rename or delete.
// The caller may roll back the target directory only when created is true.
func (s *AssetService) CopyDraftAssets(source, target *tree.PageNode, required map[string]struct{}) (created bool, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if validateServedName(source.ID) != nil || validateServedName(target.ID) != nil || s.isPageIgnored(source) || s.isPageIgnored(target) {
		return false, ErrAssetNotFound
	}
	root, err := os.OpenRoot(s.assetsDir)
	if err != nil {
		return false, err
	}
	defer func() { _ = root.Close() }()
	info, err := root.Lstat(source.ID)
	if errors.Is(err, fs.ErrNotExist) && len(required) == 0 {
		return false, nil
	}
	if err != nil || !info.IsDir() {
		return false, ErrAssetNotFound
	}
	src, err := root.OpenRoot(source.ID)
	if err != nil {
		return false, err
	}
	defer func() { _ = src.Close() }()
	entries, err := fs.ReadDir(src.FS(), ".")
	if err != nil {
		return false, err
	}

	// Only names from this directory can be opened. Never interpret the
	// Markdown destination as a file path, even after URL decoding.
	missing := len(required)
	for _, entry := range entries {
		if _, referenced := required[entry.Name()]; referenced && entry.Type().IsRegular() {
			missing--
		}
	}
	if missing != 0 {
		return false, ErrAssetNotFound
	}
	if len(entries) == 0 {
		return false, nil
	}

	if err := root.Mkdir(target.ID, 0755); err != nil {
		return false, err
	}
	dst, err := root.OpenRoot(target.ID)
	if err != nil {
		return true, err
	}
	defer func() { _ = dst.Close() }()
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		if !entry.Type().IsRegular() || validateServedName(entry.Name()) != nil {
			return true, ErrAssetNotFound
		}
		if err := copyDraftAsset(src, dst, entry.Name()); err != nil {
			return true, err
		}
	}
	return true, nil
}

func copyDraftAsset(src, dst *os.Root, name string) error {
	in, err := src.Open(name)
	if err != nil {
		return err
	}
	defer func() { _ = in.Close() }()
	info, err := in.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return ErrAssetNotFound
	}
	out, err := dst.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(out, in)
	return errors.Join(copyErr, out.Close())
}
