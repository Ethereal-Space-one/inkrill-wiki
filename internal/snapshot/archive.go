package snapshot

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"hash"
	"io"
	"maps"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/perber/wiki/internal/core/revision"
)

// Snapshot metadata used by both the writer and the restore staging area.
// A legacy ZIP has no format or member inventory. In format 2, directory
// names end in "/" and carry an empty value. Files carry a SHA-256 digest.
// Omitted optional files must still be distinguished from empty directories.
const ArchiveFormat = 2

type ArchiveMeta struct {
	ID        string            `json:"id"`
	CreatedAt time.Time         `json:"createdAt"`
	Version   string            `json:"version"`
	Format    int               `json:"format,omitempty"`
	Members   map[string]string `json:"members,omitempty"`
}

// HistoryPaths is deliberately a closed list. Never replace the entire
// .leafwiki directory, which may also contain temporary or unrelated files.
func HistoryPaths() []string {
	return []string{".leafwiki/revisions", ".leafwiki/manifests", ".leafwiki/blobs", ".leafwiki/trash"}
}

// Validate compares the extracted inventory with the writer's inventory
// before any live data is swapped. This detects corruption, not authorship.
func (meta ArchiveMeta) Validate(members map[string]string) error {
	switch meta.Format {
	case 0:
		// Legacy snapshots never held revision data.
		if meta.Members != nil {
			return errors.New("snapshot missing format version")
		}
		for name := range members {
			if strings.HasPrefix(name, ".leafwiki/") || name == ".leafwiki" {
				return errors.New("unexpected history in a legacy snapshot")
			}
		}
	case ArchiveFormat:
		if !maps.Equal(members, meta.Members) {
			return errors.New("snapshot members do not match the checksum inventory")
		}
		for _, name := range append(HistoryPaths(), "root", "assets") {
			if _, ok := members[name+"/"]; !ok {
				return fmt.Errorf("snapshot missing required directory %s", name)
			}
		}
	default:
		return fmt.Errorf("unsupported snapshot format %d", meta.Format)
	}
	return nil
}

// CheckHistory checks that every saved revision still resolves its content and its entire
// asset manifest. Content-addressed blobs are hashed once while streaming,
// even when thousands of revisions refer to the same attachment.
func CheckHistory(dataDir string) error {
	dir := filepath.Join(dataDir, ".leafwiki", "revisions")
	pages, err := os.ReadDir(dir)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	store := revision.NewFSStore(dataDir, nil)
	checked := map[string]bool{}
	for _, page := range pages {
		if !page.IsDir() {
			continue
		}
		revs, err := store.ListRevisions(page.Name())
		if err != nil {
			return fmt.Errorf("read page history: %w", err)
		}
		for _, rev := range revs {
			body, err := store.OpenContentBlob(page.Name(), rev.ContentHash)
			if err != nil {
				return fmt.Errorf("revision %s content: %w", rev.ID, err)
			}
			_ = body.Close()
			if checked[rev.AssetManifestHash] {
				continue
			}
			assets, err := store.LoadAssetManifest(rev.AssetManifestHash)
			if err != nil {
				return fmt.Errorf("revision %s manifest: %w", rev.ID, err)
			}
			for _, asset := range assets {
				f, err := store.OpenAssetBlob(asset.SHA256)
				if err != nil {
					return fmt.Errorf("revision %s attachment: %w", rev.ID, err)
				}
				info, statErr := f.Stat()
				_ = f.Close()
				if statErr != nil {
					return statErr
				}
				if info.Size() != asset.SizeBytes {
					return fmt.Errorf("revision %s attachment size mismatch", rev.ID)
				}
			}
			checked[rev.AssetManifestHash] = true
		}
	}
	return nil
}

func recordDigest(members map[string]string, name string, digest hash.Hash) error {
	sum := hex.EncodeToString(digest.Sum(nil))
	if strings.HasPrefix(name, ".leafwiki/blobs/") || strings.HasPrefix(name, ".leafwiki/manifests/") {
		expected := strings.TrimSuffix(path.Base(name), ".json")
		if len(expected) == sha256.Size*2 && sum != expected {
			return fmt.Errorf("revision checksum mismatch for %s", name)
		}
	}
	members[name] = sum
	return nil
}

// CopyMember streams the file into the archive or staging directory while
// tracking its checksum. The caller supplies the extraction budget, if any.
func CopyMember(members map[string]string, name string, dst io.Writer, copyTo func(io.Writer) error) error {
	digest := sha256.New()
	if err := copyTo(io.MultiWriter(dst, digest)); err != nil {
		return err
	}
	return recordDigest(members, name, digest)
}
