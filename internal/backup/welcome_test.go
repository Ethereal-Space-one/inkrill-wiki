package backup

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/go-git/go-git/v5/plumbing"
	"github.com/go-git/go-git/v5/plumbing/filemode"
	"github.com/go-git/go-git/v5/plumbing/object"
	"github.com/go-git/go-git/v5/storage"
	"github.com/perber/wiki/internal/core/markdown"
	"github.com/perber/wiki/internal/test_utils"
)

const (
	welcomeFile  = "welcome-to-inkrill.md"
	welcomeOrder = "{\n  \"ordered_ids\": [\n    \"starter\"\n  ]\n}\n"
)

func newWelcomeConfig(t *testing.T, bare string) Config {
	t.Helper()
	dir := t.TempDir()
	cfg := Config{
		RootDir:   filepath.Join(dir, "root"),
		AssetsDir: filepath.Join(dir, "assets"),
		Path:      "docs/wiki",
		RemoteURL: test_utils.FileURL(bare),
		SSHKey:    testSSHKeyPEM,
	}.WithSettingsDefaults()
	page, err := markdown.BuildMarkdownWithFrontmatter(markdown.Frontmatter{
		LeafWikiID: "starter", LeafWikiTitle: "欢迎使用墨溪", LeafWikiCreatorID: "system", LeafWikiLastAuthorID: "system",
		LeafWikiCreatedAt: "2026-01-01T01:02:03Z", LeafWikiUpdatedAt: "2026-01-01T01:02:04Z",
	}, markdown.WelcomeMarkdown)
	if err != nil {
		t.Fatal(err)
	}
	writeFileHelper(t, cfg.RootDir, welcomeFile, page)
	writeFileHelper(t, cfg.RootDir, ".order.json", welcomeOrder)
	return cfg
}

// A site first configured through Settings already has a generated welcome
// page and an order file. Neither belongs to the backup being recovered.
func TestFirstContactRestoreOverPristineWelcome(t *testing.T) {
	for _, hasWelcome := range []bool{true, false} {
		name := "without-welcome"
		if hasWelcome {
			name = "edited-remote-welcome"
		}
		t.Run(name, func(t *testing.T) {
			bare := initBareRemote(t)
			a, root := newRepoWithRemotePath(t, bare, "docs/wiki")
			if hasWelcome {
				writeFileHelper(t, root, welcomeFile, "owner's custom introduction\n")
			}
			writeFileHelper(t, root, ".order.json", "{\"ordered_ids\":[\"original\"]}\n")
			if err := a.RunBackup(); err != nil {
				t.Fatal(err)
			}
			original := headCommit(t, a).Hash
			cfg := newWelcomeConfig(t, bare)
			for _, stage := range []string{"first", "reopen", "rebuild"} {
				if stage == "rebuild" { // A lost local .git should not change the recovered contents either.
					dir := filepath.Dir(cfg.RootDir)
					if err := os.Rename(filepath.Join(dir, ".git"), filepath.Join(dir, "previous-git")); err != nil {
						t.Fatal(err)
					}
				}
				b, err := Init(cfg)
				if err != nil {
					t.Fatal(err)
				}
				if stage == "first" && !b.SyncedContentOnInit() {
					t.Fatal("no live resync requested")
				}
				readFileEqual(t, filepath.Join(cfg.RootDir, ".order.json"), "{\"ordered_ids\":[\"original\"]}\n")
				if hasWelcome {
					readFileEqual(t, filepath.Join(cfg.RootDir, welcomeFile), "owner's custom introduction\n")
				} else if _, err := os.Stat(filepath.Join(cfg.RootDir, welcomeFile)); !os.IsNotExist(err) {
					t.Fatalf("unexpected local welcome: %v", err)
				}
				if err := b.RunBackup(); err != nil {
					t.Fatal(err)
				}
				if headCommit(t, b).Hash != original {
					t.Fatalf("%s produced an unsolicited commit", stage)
				}
			}
		})
	}
}

func TestFirstContactKeepsLocalWork(t *testing.T) {
	bare := initBareRemote(t)
	a, root := newRepoWithRemotePath(t, bare, "docs/wiki")
	writeFileHelper(t, root, welcomeFile, "remote\n")
	writeFileHelper(t, root, ".order.json", "remote\n")
	if err := a.RunBackup(); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"empty-remote", "unrelated-remote", "body", "metadata", "order", "local-document", "attachment"} {
		t.Run(name, func(t *testing.T) {
			target := bare
			if name == "empty-remote" || name == "unrelated-remote" {
				target = initBareRemote(t)
			}
			if name == "unrelated-remote" {
				pushFirstCommitToRemote(t, target, "main", "README.md", "unrelated\n")
			}
			cfg := newWelcomeConfig(t, target)
			page := filepath.Join(cfg.RootDir, welcomeFile)
			data, err := os.ReadFile(page)
			if err != nil {
				t.Fatal(err)
			}
			want, order := string(data), welcomeOrder
			switch name {
			case "body":
				want += "local notes\n"
			case "metadata":
				want = strings.Replace(want, "leafwiki_id:", "owner: local\nleafwiki_id:", 1)
			case "order":
				order = "{\"ordered_ids\":[\"starter\",\"extra\"]}\n"
			case "local-document":
				writeFileHelper(t, cfg.RootDir, "page.md", "local text\n")
			case "attachment":
				writeFileHelper(t, cfg.AssetsDir, "starter/report.txt", "local file\n")
			}
			writeFileHelper(t, cfg.RootDir, welcomeFile, want)
			writeFileHelper(t, cfg.RootDir, ".order.json", order)
			b, err := Init(cfg)
			if err != nil {
				t.Fatal(err)
			}
			readFileEqual(t, page, want)
			readFileEqual(t, filepath.Join(cfg.RootDir, ".order.json"), order)
			if name == "local-document" {
				readFileEqual(t, filepath.Join(cfg.RootDir, "page.md"), "local text\n")
			}
			if name == "attachment" {
				readFileEqual(t, filepath.Join(cfg.AssetsDir, "starter/report.txt"), "local file\n")
			}
			if target != bare {
				if err := b.RunBackup(); err != nil {
					t.Fatal(err)
				}
				assertFileInCommit(t, headCommit(t, b), "docs/wiki/root/"+welcomeFile, want)
			}
		})
	}
}

// Build the Git tree directly so the test can represent two differently
// cased files even on machines where they share one filesystem path.
func TestFirstContactWelcomeCaseVariants(t *testing.T) {
	const variant = "Welcome-to-InkRill.md"
	for _, tc := range []struct {
		name               string
		fold, both, refuse bool
	}{
		{"remote-renamed", true, false, false},
		{"ambiguous-on-case-insensitive", true, true, true},
		{"distinct-on-case-sensitive", false, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg := newWelcomeConfig(t, initBareRemote(t))
			cfg.RemoteURL, cfg.Path = "", ""
			r, err := Init(cfg)
			if err != nil {
				t.Fatal(err)
			}
			r.liveFSCaseInsensitive = tc.fold
			blob, err := r.writeBlob([]byte("remote custom page\n"))
			if err != nil {
				t.Fatal(err)
			}
			entries := []object.TreeEntry{{Name: variant, Mode: filemode.Regular, Hash: blob}}
			if tc.both {
				entries = append(entries, object.TreeEntry{Name: welcomeFile, Mode: filemode.Regular, Hash: blob})
			}
			root, err := r.writeTree(entries)
			if err != nil {
				t.Fatal(err)
			}
			tree, err := r.writeTree([]object.TreeEntry{{Name: "root", Mode: filemode.Dir, Hash: root}})
			if err != nil {
				t.Fatal(err)
			}
			// A simulated case-sensitive volume cannot materialize both names on
			// every host, but the Git reader must preserve both on such volumes.
			if !tc.fold {
				files, err := r.filesUnder(tree, "root")
				if err != nil || len(files) != 2 {
					t.Fatalf("independent Git names: %v, %v", files, err)
				}
				return
			}
			commit, err := r.commitTree(tree, nil, "variant")
			if err != nil {
				t.Fatal(err)
			}
			n, err := r.syncContentFromRemote(commit)
			if tc.refuse {
				if err == nil || n != 0 {
					t.Fatalf("expected rejection before writing, got %d files, err %v", n, err)
				}
				readFileEqual(t, filepath.Join(cfg.RootDir, ".order.json"), welcomeOrder)
				if pristineWelcome(cfg, map[string]plumbing.Hash{variant: blob}) == nil {
					t.Fatal("starter changed on rejection")
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			readFileEqual(t, filepath.Join(cfg.RootDir, variant), "remote custom page\n")
			names, err := os.ReadDir(cfg.RootDir)
			if err != nil || len(names) != 1 || names[0].Name() != variant {
				t.Fatalf("remote spelling lost: %v (%v)", names, err)
			}
		})
	}
}

// Inject a completed local save after the initial scan, while the remote
// blob is being read. No timers or goroutine scheduling are involved.
type saveDuringRead struct {
	storage.Storer
	target plumbing.Hash
	save   func()
}

func (s *saveDuringRead) EncodedObject(kind plumbing.ObjectType, hash plumbing.Hash) (plumbing.EncodedObject, error) {
	obj, err := s.Storer.EncodedObject(kind, hash)
	if err == nil && kind == plumbing.BlobObject && hash == s.target && s.save != nil {
		s.save()
		s.save = nil
	}
	return obj, err
}

func TestFirstContactKeepsSavesDuringBlobRead(t *testing.T) {
	for _, name := range []string{welcomeFile, ".order.json", "local.md"} {
		t.Run(name, func(t *testing.T) {
			cfg := newWelcomeConfig(t, initBareRemote(t))
			cfg.RemoteURL, cfg.Path = "", ""
			r, err := Init(cfg)
			if err != nil {
				t.Fatal(err)
			}
			blob, err := r.writeBlob([]byte("remote version"))
			if err != nil {
				t.Fatal(err)
			}
			entries := []object.TreeEntry{{Name: name, Mode: filemode.Regular, Hash: blob}}
			if name == ".order.json" {
				page, err := r.writeBlob([]byte("page"))
				if err != nil {
					t.Fatal(err)
				}
				entries = append(entries, object.TreeEntry{Name: "remote.md", Mode: filemode.Regular, Hash: page})
			}
			root, err := r.writeTree(entries)
			if err != nil {
				t.Fatal(err)
			}
			tree, err := r.writeTree([]object.TreeEntry{{Name: "root", Mode: filemode.Dir, Hash: root}})
			if err != nil {
				t.Fatal(err)
			}
			commit, err := r.commitTree(tree, nil, "import")
			if err != nil {
				t.Fatal(err)
			}
			hook := &saveDuringRead{Storer: r.repo.Storer, target: blob, save: func() {
				writeFileHelper(t, cfg.RootDir, name, "locally saved")
			}}
			r.repo.Storer = hook
			if _, err := r.syncContentFromRemote(commit); err != nil {
				t.Fatal(err)
			}
			if hook.save != nil {
				t.Fatal("local save did not run")
			}
			readFileEqual(t, filepath.Join(cfg.RootDir, name), "locally saved")
		})
	}
}

func TestFirstContactMissingBlobKeepsStarter(t *testing.T) {
	cfg := newWelcomeConfig(t, initBareRemote(t))
	cfg.RemoteURL, cfg.Path = "", ""
	r, err := Init(cfg)
	if err != nil {
		t.Fatal(err)
	}
	missing := plumbing.ComputeHash(plumbing.BlobObject, []byte("unavailable content"))
	root, err := r.writeTree([]object.TreeEntry{{Name: welcomeFile, Mode: filemode.Regular, Hash: missing}})
	if err != nil {
		t.Fatal(err)
	}
	tree, err := r.writeTree([]object.TreeEntry{{Name: "root", Mode: filemode.Dir, Hash: root}})
	if err != nil {
		t.Fatal(err)
	}
	commit, err := r.commitTree(tree, nil, "incomplete remote")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := r.syncContentFromRemote(commit); err == nil {
		t.Fatal("missing blob accepted")
	}
	if pristineWelcome(cfg, map[string]plumbing.Hash{welcomeFile: missing}) == nil {
		t.Fatal("failed read changed the starter")
	}
}
