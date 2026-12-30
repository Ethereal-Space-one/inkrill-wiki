package comments

import (
	"context"
	"database/sql"
)

type Notice struct {
	ID        string `json:"id"`
	ThreadID  string `json:"threadId"`
	PageID    string `json:"pageId"`
	Title     string `json:"title"`
	Path      string `json:"path"`
	Actor     Member `json:"actor"`
	Kind      string `json:"kind"`
	CreatedAt string `json:"createdAt"`
	Read      bool   `json:"read"`
}

type Inbox struct {
	UserID string   `json:"userId"`
	Items  []Notice `json:"items"`
	Unread int      `json:"unread"`
}

const inboxSize = 100

func validNoticeIDs(ids []string) bool {
	if len(ids) == 0 || len(ids) > inboxSize {
		return false
	}
	for _, id := range ids {
		if id == "" || len(id) > 64 {
			return false
		}
	}
	return true
}

// Listed restricts a browser action to this inbox's visible notification
// IDs. Ignore stale IDs, including notices whose page has entered the trash.
func (in Inbox) Listed(ids []string) ([]string, error) {
	if !validNoticeIDs(ids) {
		return nil, ErrInvalid
	}
	requested := make(map[string]bool, len(ids))
	for _, id := range ids {
		requested[id] = true
	}
	var result []string
	for _, item := range in.Items {
		if !item.Read && requested[item.ID] {
			result = append(result, item.ID)
		}
	}
	return result, nil
}

// Events are joined to their current page route at read time. A stale
// notification can never disclose the name or path of a recycled page.
type Page struct {
	Title string
	Path  string
}

// Inbox returns unread items first so even large backlogs can be cleared.
// The caller must provide the current authenticated user's page resolver.
func (s *Store) Inbox(ctx context.Context, userID string, lookup func([]string) (map[string]Page, error)) (Inbox, error) {
	result := Inbox{UserID: userID, Items: []Notice{}}
	err := s.withDB(func(db *sql.DB) error {
		pages, err := inboxPages(ctx, db, userID)
		if err != nil || len(pages) == 0 {
			return err
		}
		live, err := lookup(pages)
		if err != nil {
			return err
		}
		rows, err := db.QueryContext(ctx, `SELECT e.id,e.thread_id,t.page_id,e.author_id,e.author_name,n.reason,e.created_at,n.read
 FROM comment_notifications n JOIN comment_events e ON n.event_id=e.id
 JOIN comment_threads t ON t.id=e.thread_id WHERE n.user_id=?
 ORDER BY n.read,e.created_at DESC,e.rowid DESC`, userID)
		if err != nil {
			return err
		}
		defer func() { _ = rows.Close() }()
		for rows.Next() {
			var n Notice
			if err := rows.Scan(&n.ID, &n.ThreadID, &n.PageID, &n.Actor.ID, &n.Actor.Username, &n.Kind, &n.CreatedAt, &n.Read); err != nil {
				return err
			}
			if n.Read && len(result.Items) >= inboxSize {
				break
			}
			route, ok := live[n.PageID]
			if !ok {
				continue
			}
			if !n.Read {
				result.Unread++
			}
			if len(result.Items) < inboxSize {
				n.Title, n.Path = route.Title, route.Path
				result.Items = append(result.Items, n)
			}
		}
		return rows.Err()
	})
	return result, err
}

func inboxPages(ctx context.Context, db *sql.DB, userID string) ([]string, error) {
	rows, err := db.QueryContext(ctx, `SELECT DISTINCT t.page_id
 FROM comment_notifications n JOIN comment_events e ON e.id=n.event_id
 JOIN comment_threads t ON t.id=e.thread_id WHERE n.user_id=?`, userID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (s *Store) MarkRead(ctx context.Context, userID string, ids []string) error {
	if !validNoticeIDs(ids) {
		return ErrInvalid
	}
	return s.transaction(ctx, func(tx *sql.Tx) error {
		for _, id := range ids {
			if _, err := tx.ExecContext(ctx, `UPDATE comment_notifications SET read=1 WHERE user_id=? AND event_id=?`, userID, id); err != nil {
				return err
			}
		}
		return nil
	})
}

// DeletePages is called only for final deletion. Foreign keys cascade to
// messages and private notifications. Soft deletion must remain reversible.
func (s *Store) DeletePages(ids []string) error {
	return s.transaction(context.Background(), func(tx *sql.Tx) error {
		for _, id := range ids {
			if _, err := tx.Exec(`DELETE FROM comment_threads WHERE page_id=?`, id); err != nil {
				return err
			}
		}
		return nil
	})
}

// Preserve the discussion's attribution, but discard a deleted user's inbox.
func (s *Store) DeleteUserNotifications(userID string) error {
	return s.withDB(func(db *sql.DB) error {
		_, err := db.Exec(`DELETE FROM comment_notifications WHERE user_id=?`, userID)
		return err
	})
}
