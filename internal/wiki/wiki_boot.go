package wiki

import (
	"context"
	"fmt"
	"path/filepath"

	"github.com/perber/wiki/internal/avatar"
	"github.com/perber/wiki/internal/branding"
	"github.com/perber/wiki/internal/core/assets"
	"github.com/perber/wiki/internal/core/auth"
	"github.com/perber/wiki/internal/core/email"
	"github.com/perber/wiki/internal/core/ignore"
	"github.com/perber/wiki/internal/core/tree"
	"github.com/perber/wiki/internal/favorites"
	httpinternal "github.com/perber/wiki/internal/http"
	"github.com/perber/wiki/internal/links"
	"github.com/perber/wiki/internal/properties"
	"github.com/perber/wiki/internal/search"
	"github.com/perber/wiki/internal/sharing"
	"github.com/perber/wiki/internal/tags"
	"github.com/perber/wiki/internal/usersettings"
	wikipages "github.com/perber/wiki/internal/wiki/pages"
	"github.com/perber/wiki/internal/wiki/pagesave"
)

// ─── Subsystem initializers ───────────────────────────────────────────────────

func (w *Wiki) initAuth(options *WikiOptions) error {
	// A corrupt users.db fails here, before InitDefaultAdmin could create
	// an admin in an empty replacement (ADR-0013).
	store, err := auth.NewUserStore(w.storageDir)
	if err != nil {
		return fmt.Errorf("failed to init user store: %w", err)
	}
	w.user = auth.NewUserService(store)
	w.user.SetEditorLimit(options.EditorLimit)
	if !options.AuthDisabled {
		if err := w.user.InitDefaultAdmin(options.AdminUsername, options.AdminEmail, options.AdminPassword); err != nil {
			return err
		}
	}
	w.userResolver, err = auth.NewUserResolver(w.UserService)
	if err != nil {
		return err
	}
	if options.TOTPEncryptionKey != "" {
		totpService, err := auth.NewTOTPService([]byte(options.TOTPEncryptionKey))
		if err != nil {
			return fmt.Errorf("invalid TOTP encryption key: %w", err)
		}
		w.totp = totpService
	}
	if !options.AuthDisabled {
		sessionStore, err := auth.NewSessionStore(w.storageDir)
		if err != nil {
			return err
		}
		sessions := auth.NewSessionManager(sessionStore, options.JWTSecret, options.AccessTokenTimeout, options.RefreshTokenTimeout)
		w.auth = auth.NewAuthService(w.user, sessions, w.totp)

		// API keys are only meaningful when authentication is meaningful:
		// key management is admin-only and RequireAdmin already hard-blocks
		// admin operations when auth is disabled, so no key can be created
		// in that mode anyway. Keeping construction inside this block (like
		// sessionStore/w.auth) means w.APIKeyService() is nil when
		// AuthDisabled, which in turn keeps the Bearer middleware from being
		// registered at all — a key created before a later --disable-auth
		// restart must not keep authenticating (and narrowing/blocking)
		// requests in a mode where auth is supposed to be irrelevant.
		//
		// The feature is additionally gated behind EnableAPIKeyManagement:
		// it ships experimental and off by default, so w.apiKeys stays nil
		// (and the Bearer middleware/admin routes stay disabled) until an
		// operator explicitly opts in.
		if options.EnableAPIKeyManagement {
			apiKeyStore, err := auth.NewAPIKeyStore(w.storageDir)
			if err != nil {
				return err
			}
			w.apiKeys = auth.NewAPIKeyService(apiKeyStore, w.auth)
		}
	}
	return nil
}

// initEmail constructs the password-reset/invite token service when both
// SMTP is configured and auth is enabled — mirroring the EnableAPIKeyManagement
// block above, this keeps w.emailTokenService nil (and the corresponding
// routes returning ErrEmailDisabled) whenever either precondition is false,
// rather than constructing something unusable. Must run after initAuth,
// which sets w.user and w.auth.
func (w *Wiki) initEmail(options *WikiOptions) error {
	if !options.SMTP.Enabled() || options.AuthDisabled {
		return nil
	}

	store, err := auth.NewEmailTokenStore(w.storageDir)
	if err != nil {
		return err
	}
	w.emailTokenStore = store

	mailer := email.NewService(options.SMTP)
	w.emailTokenService = auth.NewEmailTokenService(store, w.user, w.auth, mailer, options.SMTP.PublicURL)
	return nil
}

func (w *Wiki) initCoreServices(options *WikiOptions) error {
	// Create a shared ignore cache for multi-level .leafwikiignore resolution.
	rootDir := filepath.Join(w.storageDir, "root")
	w.ignoreCache = ignore.NewCache(rootDir)

	// One SlugService for the whole wiki: the tree, the page use cases, the
	// assets and the importer all reserve the same top-level names (ADR-0027).
	w.slug = tree.NewSlugService(httpinternal.ReservedTopLevelSegments())
	w.tree = tree.NewTreeService(w.storageDir, w.slug)
	w.tree.SetIgnoreCache(w.ignoreCache)
	if err := w.tree.LoadTree(); err != nil {
		return err
	}
	w.asset = assets.NewAssetService(w.storageDir, w.slug)
	w.asset.SetIgnoreCache(w.ignoreCache)

	return nil
}

func (w *Wiki) initLinkService() error {
	linksStore, err := links.NewLinksStore(w.storageDir)
	if err != nil {
		return fmt.Errorf("failed to init links store: %w", err)
	}
	w.links = links.NewLinkService(w.storageDir, w.tree, linksStore)
	if err := w.links.IndexAllPages(); err != nil {
		w.log.Warn("failed to index links on startup", "error", err)
	}
	return nil
}

func (w *Wiki) initTagsService() error {
	tagsStore, err := tags.NewTagsStore(w.storageDir)
	if err != nil {
		return fmt.Errorf("failed to init tags store: %w", err)
	}
	w.tags = tags.NewTagsService(tagsStore)
	return nil
}

func (w *Wiki) initPropertiesService() error {
	propsStore, err := properties.NewPropertiesStore(w.storageDir)
	if err != nil {
		return fmt.Errorf("failed to init properties store: %w", err)
	}
	w.props = properties.NewPropertiesService(propsStore)
	return nil
}

func (w *Wiki) initFavoritesService() error {
	store, err := favorites.NewFavoritesStore(w.storageDir, w.log)
	if err != nil {
		return fmt.Errorf("failed to init favorites store: %w", err)
	}
	w.favorites = store
	return nil
}

func (w *Wiki) initUserSettingsService() error {
	store, err := usersettings.NewUserSettingsStore(w.storageDir, w.log)
	if err != nil {
		return fmt.Errorf("failed to init user settings store: %w", err)
	}
	w.userSettings = usersettings.NewUserSettingsService(store)
	return nil
}

// initShareLinks opens share_links.db only when the experimental share links
// feature (#1252) is enabled. Needs the tree from initCoreServices.
func (w *Wiki) initShareLinks(options *WikiOptions) error {
	if !options.EnableShareLinks {
		return nil
	}
	store, err := sharing.NewShareLinkStore(w.storageDir, w.log)
	if err != nil {
		return fmt.Errorf("failed to init share links store: %w", err)
	}
	w.shareLinks = sharing.NewShareLinkService(store, w.tree, w.log)
	return nil
}

// bootstrapTagsAndProperties reads the snapshot before clearing either
// index. If the scan is incomplete, retain the filters that match the
// previous text index. First boot still indexes the readable subset.
func (w *Wiki) bootstrapTagsAndProperties(ctx context.Context) pagesave.SearchSnapshot {
	aborted := pagesave.SearchSnapshot{Filters: pagesave.FilterIndexFailures{Aborted: true}}
	snapshot, err := pagesave.ReadSearchSnapshot(ctx, w.tree, w.log)
	if err != nil {
		w.log.Warn("failed to read search snapshot", "error", err)
		return aborted
	}
	if snapshot.Unreadable > 0 {
		hasPages, err := w.searchIndex.HasPages(ctx)
		if err != nil {
			w.log.Warn("failed to check existing search index", "error", err)
			return aborted
		}
		if hasPages {
			return snapshot
		}
	}
	if err := w.tags.ClearIndex(); err != nil {
		w.log.Warn("failed to clear tags index before bootstrap", "error", err)
		return aborted
	}
	if err := w.props.ClearIndex(); err != nil {
		w.log.Warn("failed to clear properties index before bootstrap", "error", err)
		return aborted
	}
	snapshot.Filters.Pages = make(map[string]bool)
	for _, page := range snapshot.Inputs {
		if err := w.tags.IndexPageContent(page.PageID, page.Raw); err != nil {
			snapshot.Filters.Pages[page.PageID] = true
			w.log.Warn("failed to index tags", "pageID", page.PageID, "error", err)
		}
		if err := w.props.IndexPageContent(page.PageID, page.Raw); err != nil {
			snapshot.Filters.Pages[page.PageID] = true
			w.log.Warn("failed to index properties", "pageID", page.PageID, "error", err)
		}
	}
	return snapshot
}

func (w *Wiki) initSearch() error {
	var err error
	w.searchIndex, err = search.NewSQLiteIndex(w.storageDir)
	if err != nil {
		return fmt.Errorf("failed to init search index: %w", err)
	}
	snapshot := w.bootstrapTagsAndProperties(w.shutdownCtx)
	w.status = search.NewIndexingStatus()
	// Acquire before launching so a fast resync cannot overtake the initial
	// scan and then have its counters overwritten by an older bootstrap.
	lock := w.ContentLock()
	lock.Lock()
	w.status.Start()
	searchEffect := pagesave.NewSearchIndexSideEffect(w.searchIndex, w.tree, w.log, w.metrics)
	w.log.Info("search indexing started")
	w.reloadWG.Add(1)
	go func() {
		defer w.reloadWG.Done()
		// Serialize publication of the snapshot with
		// page writes so the bootstrap cannot race or overwrite a newer edit.
		defer lock.Unlock()
		defer w.status.AbortIfActive()
		if err := searchEffect.Publish(w.shutdownCtx, w.status, snapshot); err != nil {
			w.log.Warn("search bootstrap failed", "error", err)
		} else {
			w.log.Info("search indexing completed")
		}
	}()
	return nil
}

func (w *Wiki) initBranding() error {
	var err error
	w.branding, err = branding.NewBrandingService(w.storageDir)
	if err != nil {
		return fmt.Errorf("failed to init branding service: %w", err)
	}
	return nil
}

func (w *Wiki) initAvatarService() error {
	var err error
	w.avatar, err = avatar.NewAvatarService(w.storageDir)
	if err != nil {
		return fmt.Errorf("failed to init avatar service: %w", err)
	}
	return nil
}

func (w *Wiki) ensureBaselineRevisions() {
	var ids []string
	if err := w.tree.WalkNodes(func(id string) error {
		ids = append(ids, id)
		return nil
	}); err != nil {
		w.log.Warn("failed to enumerate pages for baseline revisions", "error", err)
		return
	}
	if len(ids) == 0 {
		return
	}
	pages, pageErrs := w.tree.GetPages(ids)
	var valid []*tree.Page
	for i, p := range pages {
		if pageErrs[i] != nil {
			w.log.Warn("failed to load page for baseline revision", "pageID", ids[i], "error", pageErrs[i])
			continue
		}
		if p != nil {
			valid = append(valid, p)
		}
	}
	if len(valid) == 0 {
		return
	}
	errs := w.revision.RecordContentUpdates(valid, SYSTEM_USER_ID, "baseline")
	for i, err := range errs {
		if err != nil {
			w.log.Warn("baseline revision failed", "pageID", valid[i].ID, "error", err)
		}
	}
}

func (w *Wiki) EnsureWelcomePage() error {
	if w.tree.HasPages() {
		w.log.Info("Welcome page already exists, skipping creation")
		return nil
	}
	o := w.newPageOrchestrator()
	k := tree.NodeKindPage
	createOut, err := wikipages.NewCreatePageUseCase(w.tree, w.slug, o, w.log, w.metrics).Execute(
		context.Background(),
		wikipages.CreatePageInput{UserID: SYSTEM_USER_ID, Title: "欢迎使用墨溪", Slug: "welcome-to-inkrill", Kind: &k},
	)
	if err != nil {
		return err
	}
	p := createOut.Page

	content := `墨溪是自托管的团队 Wiki。文档以 Markdown 文件保存在本机。

## 开始使用

1. 在侧栏创建页面或目录。
2. 打开编辑页，在可视化和 Markdown 模式间切换。可视化模式下输入 **/** 打开格式菜单。
3. 保存后，在右侧历史面板查看差异或恢复版本。

管理员可在设置中导入包含 Markdown 和附件的 ZIP。开启快照后还可在设置中备份整站。

墨溪基于 [LeafWiki](https://github.com/perber/leafwiki) 开发，保留原项目的 MIT 许可。
`
	current, err := w.tree.GetPage(p.ID)
	if err != nil {
		return err
	}
	if _, err := wikipages.NewUpdatePageUseCase(w.tree, w.slug, o, w.log, w.metrics).Execute(
		context.Background(),
		wikipages.UpdatePageInput{UserID: SYSTEM_USER_ID, ID: p.ID, Version: current.Version(), Title: p.Title, Slug: p.Slug, Content: &content, Kind: &k},
	); err != nil {
		return err
	}

	return nil
}
