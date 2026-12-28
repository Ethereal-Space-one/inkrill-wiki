package backup

import (
	"os"
	"path/filepath"
	"testing"
)

// Let the test volume decide which names really alias. Uppercasing is not
// sufficient on Windows: e.g. the two lowercase sigmas may both be valid.
func volumeNameCollision(t *testing.T, names ...string) bool {
	t.Helper()
	dir := t.TempDir()
	for _, name := range names {
		f, err := os.OpenFile(filepath.Join(dir, name), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if os.IsExist(err) {
			return true
		}
		if err != nil {
			t.Fatal(err)
		}
		if err := f.Close(); err != nil {
			t.Fatal(err)
		}
	}
	return false
}

func TestFirstContactChecksAllSiblingSpellings(t *testing.T) {
	// On Windows the middle entry can be independent even though the
	// outer entries alias. Comparing only the last spelling misses this.
	names := []string{"Σ.txt", "ς.txt", "σ.txt"}
	conflict := volumeNameCollision(t, names...)
	bare := initBareRemote(t)
	cfg := newWelcomeConfig(t, bare)
	cfg.Path = ""
	original := restoreRemote(t, bare, names...)
	repo, err := Init(cfg)
	if conflict {
		if err == nil {
			t.Fatal("accepted aliased siblings")
		}
		readFileEqual(t, filepath.Join(cfg.RootDir, ".order.json"), welcomeOrder)
		if _, err := os.Stat(filepath.Join(cfg.RootDir, "remote.md")); !os.IsNotExist(err) {
			t.Fatal("remote page written despite collision")
		}
		return
	}
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range names {
		readFileEqual(t, filepath.Join(cfg.AssetsDir, name), "from remote: "+name)
	}
	if err := repo.RunBackup(); err != nil {
		t.Fatal(err)
	}
	if headCommit(t, repo).Hash != original {
		t.Fatal("backup changed distinct remote names")
	}
}

func TestFirstContactDistinguishesStarterLookalikes(t *testing.T) {
	const other = "welcome-to-ınkrill.md" // dotless i
	bare := initBareRemote(t)
	repo, root := newRepoWithRemote(t, bare)
	distinct := !volumeNameCollision(t, welcomeFile, other)
	if distinct {
		writeFileHelper(t, root, welcomeFile, "owner welcome")
	}
	writeFileHelper(t, root, other, "independent document")
	if err := repo.RunBackup(); err != nil {
		t.Fatal(err)
	}
	original := headCommit(t, repo).Hash
	cfg := newWelcomeConfig(t, bare)
	cfg.Path = ""
	fresh, err := Init(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if distinct {
		readFileEqual(t, filepath.Join(cfg.RootDir, welcomeFile), "owner welcome")
	}
	readFileEqual(t, filepath.Join(cfg.RootDir, other), "independent document")
	if err := fresh.RunBackup(); err != nil {
		t.Fatal(err)
	}
	if headCommit(t, fresh).Hash != original {
		t.Fatal("backup lost a welcome page spelling")
	}
}

func TestPullUsesVolumeRulesForEditedFiles(t *testing.T) {
	for _, tc := range []struct{ name, local, remote string }{
		{"sigma-final", "Σ.md", "ς.md"},
		{"sigma", "Σ.md", "σ.md"},
		{"dotless-i", "i.md", "ı.md"},
		{"dotted-i", "i.md", "İ.md"},
		{"cherokee", "Ꭰ.md", "ꭰ.md"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			conflict := volumeNameCollision(t, tc.local, tc.remote)
			bare := initBareRemote(t)
			repo, root := newRepoWithRemote(t, bare)
			writeFileHelper(t, root, tc.local, "local edit")
			commitToRemote(t, bare, "root/"+tc.remote, "remote edit")
			err := repo.Pull()
			readFileEqual(t, filepath.Join(root, tc.local), "local edit")
			if conflict {
				if err == nil || !repo.Status().NeedsIntervention {
					t.Fatalf("expected a conflict for aliased paths, got %v", err)
				}
				return
			}
			if err != nil {
				t.Fatalf("distinct names should coexist: %v", err)
			}
			readFileEqual(t, filepath.Join(root, tc.remote), "remote edit")
		})
	}
}

// Exercise the Windows mapping logic even when the test host uses another
// case table. Its answer must match that volume, including on a repeat call.
func TestVolumeUppercaseProbe(t *testing.T) {
	dir := t.TempDir()
	r := &Repository{repoDir: dir}
	for _, pair := range [][2]rune{{'ς', 'Σ'}, {'σ', 'Σ'}, {'ı', 'I'}, {'ꭰ', 'Ꭰ'}, {'é', 'É'}} {
		ch, upper := pair[0], pair[1]
		want := ch
		if volumeNameCollision(t, string(ch)+".md", string(upper)+".md") {
			want = upper
		}
		for range 2 {
			if err := r.checkWindowsCase(string(ch) + ".md"); err != nil {
				t.Fatal(err)
			}
			if got := r.windowsUpper(ch); got != want {
				t.Errorf("volume mapping for %U: got %U, want %U", ch, got, want)
			}
		}
	}
	if files, err := os.ReadDir(dir); err != nil || len(files) != 0 {
		t.Fatalf("probe left files: %v (%v)", files, err)
	}
}
