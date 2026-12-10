package revision

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestRevisionIndexRejectsAnEntryForAnotherRevision(t *testing.T) {
	store := NewFSStore(t.TempDir(), nil)
	created := time.Date(2026, 7, 1, 1, 0, 0, 0, time.UTC)
	record := &Revision{ID: "prefix_other", PageID: "one", CreatedAt: created}
	if err := store.SaveRevision(record); err != nil {
		t.Fatal(err)
	}
	name := filepath.Base(store.revisionFilePath(record.PageID, record.ID, created))
	if err := writeJSONAtomic(store.revisionIndexPath("one"), revisionIndex{"other": name}); err != nil {
		t.Fatal(err)
	}
	if rev, err := store.GetRevision("one", "other"); err == nil || rev != nil {
		t.Fatalf("read a revision whose identity did not match the requested ID: %#v, %v", rev, err)
	}
	if rev, err := store.GetRevision("one", record.ID); err != nil || rev == nil || rev.ID != record.ID {
		t.Fatalf("could not recover the canonical revision from the directory: %#v, %v", rev, err)
	}
}

func TestRevisionIndexRequiresBasename(t *testing.T) {
	store := NewFSStore(t.TempDir(), nil)
	created := time.Date(2026, 7, 1, 1, 0, 0, 0, time.UTC)
	record := &Revision{ID: "record", PageID: "one", CreatedAt: created}
	nested := filepath.Join(store.revisionsPageDir("one"), "nested")
	if err := os.MkdirAll(nested, 0o755); err != nil {
		t.Fatal(err)
	}
	name := filepath.Base(store.revisionFilePath(record.PageID, record.ID, created))
	if err := writeJSONAtomic(filepath.Join(nested, name), record); err != nil {
		t.Fatal(err)
	}
	if err := writeJSONAtomic(store.revisionIndexPath("one"), revisionIndex{record.ID: filepath.Join("nested", name)}); err != nil {
		t.Fatal(err)
	}
	if rev, err := store.GetRevision(record.PageID, record.ID); err == nil || rev != nil {
		t.Fatalf("loaded a revision from a nested index path: %#v, %v", rev, err)
	}
}

func TestRevisionMetadataMustBelongToTheEnclosingPage(t *testing.T) {
	store := NewFSStore(t.TempDir(), nil)
	created := time.Date(2026, 7, 1, 1, 0, 0, 0, time.UTC)
	dir := store.revisionsPageDir("owning-page")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	path := store.revisionFilePath("owning-page", "record", created)
	if err := writeJSONAtomic(path, &Revision{PageID: "another-page", ID: "record", CreatedAt: created}); err != nil {
		t.Fatal(err)
	}
	if rev, err := store.GetLatestRevision("owning-page"); err == nil || rev != nil {
		t.Fatalf("decoded metadata for a different page: %#v, %v", rev, err)
	}
}

func TestRevisionBlobReadersRequireCanonicalHashes(t *testing.T) {
	store := NewFSStore(t.TempDir(), nil)
	hash, err := store.SaveContentBlob("page", []byte("retained data"))
	if err != nil {
		t.Fatal(err)
	}
	if blob, err := store.ReadContentBlob("page", " "+hash); err == nil || blob != nil {
		t.Fatalf("noncanonical content hash returned a blob: %q, %v", blob, err)
	}
	manifestHash := sha256HexBytes([]byte("stored manifest"))
	manifestPath := store.assetManifestPath(manifestHash)
	if err := os.MkdirAll(filepath.Dir(manifestPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := writeJSONAtomic(manifestPath, assetManifest{Items: []AssetRef{{Name: "asset.txt", SHA256: "not-a-sha256"}}}); err != nil {
		t.Fatal(err)
	}
	if refs, err := store.LoadAssetManifest(manifestHash); err == nil || refs != nil {
		t.Fatalf("accepted a manifest containing a malformed hash: %v, %v", refs, err)
	}
}

func TestContentBlobDoesNotUseLinkedPageStorage(t *testing.T) {
	store := NewFSStore(t.TempDir(), nil)
	hash, err := store.SaveContentBlob("another-page", []byte("private blob"))
	if err != nil {
		t.Fatal(err)
	}
	contentDir := filepath.Join(store.baseDir(), "blobs", "content")
	revisionTestSymlink(t, filepath.Join(contentDir, "another-page"), filepath.Join(contentDir, "owning-page"))
	if blob, err := store.ReadContentBlob("owning-page", hash); err == nil || blob != nil {
		t.Fatalf("linked page's content was readable: %q, %v", blob, err)
	}
	if _, err := store.SaveContentBlob("owning-page", []byte("unexpected write")); err == nil {
		t.Fatal("accepted a write through a linked page storage directory")
	}
}

func TestRevisionCaptureNeverReadsLinkedLiveAssets(t *testing.T) {
	service, _, dir := newRevisionTestService(t)
	writeLiveAsset(t, dir, "another", "other.txt", "another page's attachment")
	otherFile := filepath.Join(service.liveAssetDir("another"), "other.txt")
	revisionTestSymlink(t, service.liveAssetDir("another"), service.liveAssetDir("linked"))
	if refs, err := service.scanLiveAssets("linked"); err == nil || refs != nil {
		t.Fatalf("accepted a linked page asset directory: %v, %v", refs, err)
	}

	writeLiveAsset(t, dir, "owned", "owned.txt", "ordinary attachment")
	revisionTestSymlink(t, otherFile, filepath.Join(service.liveAssetDir("owned"), "linked.txt"))
	refs, err := service.scanLiveAssets("owned")
	if err != nil || len(refs) != 1 || refs[0].Name != "owned.txt" {
		t.Fatalf("capture should only record the regular attachment: %v, %v", refs, err)
	}
	otherContent := "another page's attachment"
	linkedRef := AssetRef{Name: "linked.txt", SHA256: sha256HexBytes([]byte(otherContent)), SizeBytes: int64(len(otherContent))}
	if err := service.persistLiveAssets("owned", []AssetRef{linkedRef}); err == nil {
		t.Fatal("persistence copied a linked attachment")
	}
}

func TestOpenRevisionAssetRejectsLinkedBlob(t *testing.T) {
	service, pages, dir := newRevisionTestService(t)
	pageID := createRevisionTestPage(t, pages, "Page", "page", "content")
	writeLiveAsset(t, dir, pageID, "attachment.txt", "attachment")
	rev, _, err := service.RecordAssetChange(pageID, "staff", "added attachment")
	if err != nil {
		t.Fatal(err)
	}
	asset, file, err := service.OpenRevisionAsset(pageID, rev.ID, "attachment.txt")
	if err != nil {
		t.Fatal(err)
	}
	_ = file.Close()
	if err := os.Remove(asset.Path); err != nil {
		t.Fatal(err)
	}
	otherFile := filepath.Join(dir, "other.txt")
	if err := os.WriteFile(otherFile, []byte("other content"), 0o644); err != nil {
		t.Fatal(err)
	}
	revisionTestSymlink(t, otherFile, asset.Path)
	if asset, file, err := service.OpenRevisionAsset(pageID, rev.ID, "attachment.txt"); err == nil || asset != nil || file != nil {
		if file != nil {
			_ = file.Close()
		}
		t.Fatal("opened an attachment through a linked revision blob")
	}
}

func revisionTestSymlink(t *testing.T, target, name string) {
	t.Helper()
	if err := os.Symlink(target, name); err != nil {
		t.Skipf("symbolic links are unavailable: %v", err)
	}
}
