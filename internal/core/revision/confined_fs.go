package revision

import (
	"crypto/rand"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// openConfinedDir anchors at the configured directory and checks each
// component. os.Root protects against escapes, and rejecting links also
// prevents one page's directory from aliasing another under the same root.
func openConfinedDir(base, dir string, create bool) (*os.Root, error) {
	relative, err := filepath.Rel(base, dir)
	if err != nil || !filepath.IsLocal(relative) {
		return nil, fmt.Errorf("directory is outside the storage root")
	}
	root, err := os.OpenRoot(base)
	if create && os.IsNotExist(err) {
		if err := os.MkdirAll(base, 0o755); err != nil {
			return nil, err
		}
		root, err = os.OpenRoot(base)
	}
	if err != nil || relative == "." {
		return root, err
	}
	for _, name := range strings.Split(relative, string(os.PathSeparator)) {
		child, err := openConfinedChildDir(root, name, create)
		_ = root.Close()
		if err != nil {
			return nil, err
		}
		root = child
	}
	return root, nil
}

func openConfinedChildDir(root *os.Root, name string, create bool) (*os.Root, error) {
	info, err := root.Lstat(name)
	if create && os.IsNotExist(err) {
		if err := root.Mkdir(name, 0o755); err != nil && !os.IsExist(err) {
			return nil, err
		}
		info, err = root.Lstat(name)
	}
	if err != nil {
		return nil, err
	}
	if info.Mode().Type() != os.ModeDir {
		return nil, fmt.Errorf("expected a directory at %q", name)
	}
	child, err := root.OpenRoot(name)
	if err != nil {
		return nil, err
	}
	opened, err := child.Stat(".")
	if err != nil || !os.SameFile(info, opened) {
		_ = child.Close()
		return nil, fmt.Errorf("directory changed while opening %q", name)
	}
	return child, nil
}

func statRegular(root *os.Root, name string) (os.FileInfo, error) {
	info, err := root.Lstat(name)
	if err == nil && !info.Mode().IsRegular() {
		return nil, fmt.Errorf("expected a regular file at %q", name)
	}
	return info, err
}

func openRegular(root *os.Root, name string) (*os.File, error) {
	info, err := statRegular(root, name)
	if err != nil {
		return nil, err
	}
	f, err := root.Open(name)
	if err != nil {
		return nil, err
	}
	opened, err := f.Stat()
	if err != nil || !opened.Mode().IsRegular() || !os.SameFile(info, opened) {
		_ = f.Close()
		return nil, fmt.Errorf("file changed while opening %q", name)
	}
	return f, nil
}

func createConfinedTemp(root *os.Root) (*os.File, string, error) {
	name := ".tmp-" + rand.Text()
	f, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	return f, name, err
}

func writeConfinedFile(root *os.Root, name string, write func(io.Writer) error) error {
	if _, err := statRegular(root, name); err != nil && !os.IsNotExist(err) {
		return err
	}
	f, tempName, err := createConfinedTemp(root)
	if err != nil {
		return err
	}
	defer func() {
		_ = f.Close()
		_ = root.Remove(tempName)
	}()
	if err := write(f); err != nil {
		return err
	}
	if err := f.Sync(); err != nil {
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return root.Rename(tempName, name)
}

func (s *FSStore) openFile(path string) (*os.File, error) {
	root, err := openConfinedDir(s.storageDir, filepath.Dir(path), false)
	if err != nil {
		return nil, err
	}
	defer func() { _ = root.Close() }()
	return openRegular(root, filepath.Base(path))
}

func (s *FSStore) writeFile(path string, data []byte, ifMissing bool) error {
	root, err := openConfinedDir(s.storageDir, filepath.Dir(path), true)
	if err != nil {
		return err
	}
	defer func() { _ = root.Close() }()
	name := filepath.Base(path)
	if ifMissing {
		if _, err := statRegular(root, name); err == nil {
			return nil
		} else if !os.IsNotExist(err) {
			return err
		}
	}
	return writeConfinedFile(root, name, func(dst io.Writer) error {
		_, err := dst.Write(data)
		return err
	})
}
