package importer

import (
	"archive/zip"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"

	"github.com/perber/wiki/internal/core/shared"
)

const logCloseFailed = "close failed"

// DuplicateZipEntryError names the archive entry that would have overwritten
// a file during extraction, before the planner could inspect either version.
type DuplicateZipEntryError struct{ Name string }

func (e *DuplicateZipEntryError) Error() string {
	return fmt.Sprintf("duplicate archive path %q", e.Name)
}

type ZipExtractor struct {
	log *slog.Logger
}

func NewZipExtractor() *ZipExtractor {
	return &ZipExtractor{
		log: slog.Default().With("component", "ZipExtractor"),
	}
}

func (x *ZipExtractor) ExtractToTemp(zipPath string) (*ZipWorkspace, error) {
	return x.ExtractToDir(zipPath, "")
}

func (x *ZipExtractor) ExtractToDir(zipPath string, baseDir string) (*ZipWorkspace, error) {
	return x.extractToDirWithLimits(zipPath, baseDir, shared.DefaultZipExtractionLimits, 0)
}

func (x *ZipExtractor) extractToDirWithLimits(zipPath string, baseDir string, limits shared.ExtractionLimits, maxMarkdownBytes int64) (*ZipWorkspace, error) {
	r, err := zip.OpenReader(zipPath)
	if err != nil {
		return nil, fmt.Errorf("open zip: %w", err)
	}
	defer func() {
		if err := r.Close(); err != nil {
			x.log.Error(logCloseFailed, "error", err)
		}
	}()

	if err := limits.CheckEntryCount(r.File); err != nil {
		return nil, fmt.Errorf("extract zip: %w", err)
	}

	parentDir := baseDir
	if parentDir == "" {
		parentDir = ""
	} else if err := os.MkdirAll(parentDir, 0o755); err != nil {
		return nil, fmt.Errorf("mkdirall: %w", err)
	}

	root, err := os.MkdirTemp(parentDir, "import-*")
	if err != nil {
		return nil, fmt.Errorf("mkdtemp: %w", err)
	}

	ws := &ZipWorkspace{Root: root}
	// Helper to clean up and return error
	fail := func(e error) (*ZipWorkspace, error) {
		if err = ws.Cleanup(); err != nil {
			x.log.Error("cleanup failed", "error", err)
		}
		return nil, e
	}

	budget := shared.NewSizeBudget(limits.MaxTotalBytes)
	for _, f := range r.File {
		name := strings.TrimSpace(f.Name)
		if name == "" {
			continue
		}
		if f.FileInfo().IsDir() {
			continue
		}

		destPath, err := safeJoin(ws.Root, name)
		if err != nil {
			return fail(fmt.Errorf("invalid zip entry %q: %w", f.Name, err))
		}

		if err := os.MkdirAll(filepath.Dir(destPath), 0o755); err != nil {
			return fail(fmt.Errorf("mkdir: %w", err))
		}

		entryLimits := limits
		if maxMarkdownBytes > 0 && strings.EqualFold(filepath.Ext(name), ".md") {
			entryLimits.MaxEntryBytes = min(limits.MaxEntryBytes, maxMarkdownBytes)
		}

		// Extract single file in inner scope to ensure deterministic cleanup per iteration
		if err := func() error {
			rc, err := f.Open()
			if err != nil {
				return fmt.Errorf("open zip entry: %w", err)
			}
			defer func() {
				if err := rc.Close(); err != nil {
					x.log.Error(logCloseFailed, "error", err)
				}
			}()

			out, err := os.OpenFile(destPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
			if os.IsExist(err) {
				return &DuplicateZipEntryError{Name: name}
			}
			if err != nil {
				return fmt.Errorf("create file: %w", err)
			}
			defer func() {
				if err := out.Close(); err != nil {
					x.log.Error(logCloseFailed, "error", err)
				}
			}()

			if err := shared.CopyWithBudget(out, rc, f.CompressedSize64, entryLimits, budget); err != nil {
				return fmt.Errorf("write file: %w", err)
			}

			return nil
		}(); err != nil {
			return fail(err)
		}
	}

	return ws, nil
}

func safeJoin(baseDir, zipEntryName string) (string, error) {
	clean := filepath.Clean(filepath.FromSlash(zipEntryName))
	if filepath.IsAbs(clean) {
		return "", fmt.Errorf("absolute path not allowed")
	}
	dest := filepath.Join(baseDir, clean)

	baseClean := filepath.Clean(baseDir) + string(filepath.Separator)
	destClean := filepath.Clean(dest)

	if !strings.HasPrefix(destClean+string(filepath.Separator), baseClean) {
		return "", fmt.Errorf("path traversal detected: %q", zipEntryName)
	}
	return destClean, nil
}
