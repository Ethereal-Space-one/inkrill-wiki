package wiki

import "time"

func (w *Wiki) startTrashCleanup(days int) {
	if days <= 0 {
		return
	}
	w.expireTrash(time.Now().UTC(), days)
	w.trashWG.Add(1)
	go func() {
		defer w.trashWG.Done()
		ticker := time.NewTicker(24 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-w.shutdownCtx.Done():
				return
			case now := <-ticker.C:
				w.expireTrash(now.UTC(), days)
			}
		}
	}()
}

func (w *Wiki) expireTrash(now time.Time, days int) {
	if days <= 0 {
		return
	}
	cutoff := now.AddDate(0, 0, -days)
	lock := w.ContentLock()
	lock.Lock()
	defer lock.Unlock()
	items, err := w.tree.ListTrash()
	if err != nil {
		w.log.Warn("trash expiry scan failed", "error", err)
		return
	}
	for _, item := range items {
		if w.shutdownCtx.Err() != nil {
			return
		}
		if item.DeletedAt.After(cutoff) {
			continue
		}
		if ids, err := w.tree.PurgeTrashPages(item.ID); err != nil {
			w.log.Warn("trash expiry failed", "entry", item.ID, "error", err)
		} else {
			if w.comments != nil {
				if clearErr := w.comments.DeletePages(ids); clearErr != nil {
					w.log.Warn("failed to expire page comments", "error", clearErr)
				}
			}
			w.log.Info("expired trash entry", "entry", item.ID, "pages", item.Pages)
		}
	}
}
