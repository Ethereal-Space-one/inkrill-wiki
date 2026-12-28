package backup

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	gogit "github.com/go-git/go-git/v5"
	"github.com/go-git/go-git/v5/plumbing"
	"github.com/go-git/go-git/v5/plumbing/filemode"
	"github.com/go-git/go-git/v5/plumbing/object"
)

// Create the remote tree directly. A checkout on a folding volume could
// not represent both versions in the first place.
func restoreRemote(t *testing.T, bare string, assets ...string) plumbing.Hash {
	t.Helper()
	repo, err := gogit.PlainOpen(bare)
	if err != nil {
		t.Fatal(err)
	}
	r := &Repository{repo: repo, cfg: Config{}.WithSettingsDefaults()}
	files := func(names ...string) plumbing.Hash {
		entries := make([]object.TreeEntry, 0, len(names))
		for _, name := range names {
			hash, err := r.writeBlob([]byte("from remote: " + name))
			if err != nil {
				t.Fatal(err)
			}
			entries = append(entries, object.TreeEntry{Name: name, Mode: filemode.Regular, Hash: hash})
		}
		hash, err := r.writeTree(entries)
		if err != nil {
			t.Fatal(err)
		}
		return hash
	}
	tree, err := r.writeTree([]object.TreeEntry{
		{Name: "root", Mode: filemode.Dir, Hash: files("remote.md")},
		{Name: "assets", Mode: filemode.Dir, Hash: files(assets...)},
	})
	if err != nil {
		t.Fatal(err)
	}
	commit, err := r.commitTree(tree, nil, "remote content")
	if err != nil {
		t.Fatal(err)
	}
	if err := r.setHead(commit); err != nil {
		t.Fatal(err)
	}
	return commit
}

func TestFirstContactChecksAssetsBeforeReplacingStarter(t *testing.T) {
	for _, tc := range []struct{ name, first, second string }{
		{"invalid-name", "photo.png", `bad\name.png`},
		{"case", "photo.png", "Photo.png"},
		{"canonical", "café.png", "cafe\u0301.png"},
		{"unicode-case", "Σ.png", "ς.png"},
		{"sharp-s", "ß.png", "ss.png"},
		{"dotted-i", "i.png", "İ.png"},
		{"dotless-i", "i.png", "ı.png"},
		{"cherokee", "Ꭰ.png", "ꭰ.png"},
		{"combining-order", "α\u0345\u0301.png", "α\u0301\u0345.png"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			// Use the host volume to decide which pairs must be rejected.
			// Names that really can coexist must both survive the next backup.
			reject := true
			if tc.name != "invalid-name" {
				probe := t.TempDir()
				writeFileHelper(t, probe, tc.first, "probe")
				second, err := os.OpenFile(filepath.Join(probe, tc.second), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
				if err == nil {
					if err := second.Close(); err != nil {
						t.Fatal(err)
					}
					reject = false
				} else if !os.IsExist(err) {
					t.Fatal(err)
				}
				t.Logf("%q and %q alias on this volume: %t", tc.first, tc.second, reject)
			}
			bare := initBareRemote(t)
			cfg := newWelcomeConfig(t, bare)
			cfg.Path = ""
			names := []string{tc.first, tc.second}
			original := restoreRemote(t, bare, names...)
			if reject {
				_, err := Init(cfg)
				if err == nil {
					t.Fatal("invalid or ambiguous attachment names accepted")
				}
				if !strings.Contains(err.Error(), "read remote assets tree") {
					t.Fatalf("wrong failure: %v", err)
				}
				if _, err := os.Stat(filepath.Join(cfg.RootDir, "remote.md")); !os.IsNotExist(err) {
					t.Fatal("remote content leaked into the live site before attachment validation")
				}
				if pristineWelcome(cfg, map[string]plumbing.Hash{"remote.md": {}}) == nil {
					t.Fatal("rejected restore changed local starter")
				}
				if _, err := os.Stat(filepath.Join(filepath.Dir(cfg.RootDir), ".git")); !os.IsNotExist(err) {
					t.Fatal("failed first contact left a .git behind")
				}
				for _, name := range names {
					if _, err := os.Stat(filepath.Join(cfg.AssetsDir, name)); !os.IsNotExist(err) {
						t.Fatal("unexpected local attachment")
					}
				}
				names = names[:1]
				original = restoreRemote(t, bare, names...)
			}
			for _, stage := range []string{"restore", "restart"} {
				b, err := Init(cfg)
				if err != nil {
					t.Fatal(err)
				}
				readFileEqual(t, filepath.Join(cfg.RootDir, "remote.md"), "from remote: remote.md")
				for _, name := range names {
					readFileEqual(t, filepath.Join(cfg.AssetsDir, name), "from remote: "+name)
				}
				if err := b.RunBackup(); err != nil {
					t.Fatal(err)
				}
				if headCommit(t, b).Hash != original {
					t.Fatalf("%s rewrote restored content", stage)
				}
			}
		})
	}
}

// The same alias check must protect an existing local edit during a later pull.
func TestPullPreservesEditedFileUnderUnicodeAlias(t *testing.T) {
	for _, tc := range [][2]string{
		{"café.md", "cafe\u0301.md"},
		{"Σ.md", "ς.md"},
		{"Ꭰ.md", "ꭰ.md"},
		{"α\u0345\u0301.md", "α\u0301\u0345.md"},
	} {
		t.Run(tc[0], func(t *testing.T) {
			bare := initBareRemote(t)
			r, root := newRepoWithRemote(t, bare)
			writeFileHelper(t, root, tc[0], "locally edited")
			if _, err := os.Stat(filepath.Join(root, tc[1])); os.IsNotExist(err) {
				t.Skip("distinct on this filesystem")
			} else if err != nil {
				t.Fatal(err)
			}
			commitToRemote(t, bare, "root/"+tc[1], "remote version")
			if err := r.Pull(); err == nil {
				t.Error("pull accepted a remote alias for an edited local file")
			}
			readFileEqual(t, filepath.Join(root, tc[0]), "locally edited")
		})
	}
}
