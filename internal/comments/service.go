package comments

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/google/uuid"
)

// An event identifies a single user action, including a resolve or reopen.
// Its insertion, the thread revision, and all notifications commit together.
const schema = `
CREATE TABLE IF NOT EXISTS comment_threads (
 id TEXT PRIMARY KEY,
 page_id TEXT NOT NULL,
 anchor TEXT NOT NULL,
 revision INTEGER NOT NULL,
 resolved INTEGER NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS threads_by_page ON comment_threads(page_id,updated_at DESC);
CREATE TABLE IF NOT EXISTS comment_events (
 id TEXT PRIMARY KEY,
 thread_id TEXT NOT NULL REFERENCES comment_threads(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL,
 kind TEXT NOT NULL,
 author_id TEXT NOT NULL,
 author_name TEXT NOT NULL,
 body TEXT NOT NULL,
 mentions TEXT NOT NULL,
 created_at TEXT NOT NULL,
 request_hash TEXT NOT NULL,
 UNIQUE(thread_id,revision)
);
CREATE TABLE IF NOT EXISTS comment_notifications (
 user_id TEXT NOT NULL,
 event_id TEXT NOT NULL REFERENCES comment_events(id) ON DELETE CASCADE,
 reason TEXT NOT NULL,
 read INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(user_id,event_id)
);
CREATE INDEX IF NOT EXISTS notices_by_event ON comment_notifications(event_id);
`

var (
	ErrInvalid  = errors.New("invalid comment")
	ErrMember   = errors.New("invalid mention")
	ErrMissing  = errors.New("thread not found")
	ErrStale    = errors.New("stale comment")
	ErrResolved = errors.New("thread is resolved")
)

type Member struct {
	ID       string `json:"id"`
	Username string `json:"username"`
}

// Coordinates are UTF-16 offsets in the displayed document, not byte offsets
// in Markdown. The create handler binds them to the saved collaboration version.
type Anchor struct {
	Quote      string `json:"quote"`
	Prefix     string `json:"prefix"`
	Suffix     string `json:"suffix"`
	Start      int    `json:"start"`
	Occurrence int    `json:"occurrence"`
	Count      int    `json:"count"`
}

type Message struct {
	ID        string   `json:"id"`
	Author    Member   `json:"author"`
	Body      string   `json:"body"`
	Mentions  []Member `json:"mentions"`
	CreatedAt string   `json:"createdAt"`
}

type Thread struct {
	ID       string    `json:"id"`
	Anchor   Anchor    `json:"anchor"`
	Resolved bool      `json:"resolved"`
	Revision int       `json:"revision"`
	Messages []Message `json:"messages"`
}

// Mutation is constructed from a checked browser session and request. Names
// are always obtained from the active site directory, never the request body.
type Mutation struct {
	PageID, ThreadID, UserID, RequestID, Version, Body string
	Mentions                                           []string
	Anchor                                             *Anchor
	Resolved                                           *bool
	Revision                                           int
}

func validText(s string, limit int) bool {
	return !strings.ContainsRune(s, 0) && len(utf16.Encode([]rune(s))) <= limit
}

func (a Anchor) valid() bool {
	return a.Start >= 0 && a.Start <= 1<<30 && a.Count > 0 && a.Count <= 1<<30 && a.Occurrence >= 0 && a.Occurrence < a.Count &&
		strings.TrimSpace(a.Quote) != "" && validText(a.Quote, 1000) && validText(a.Prefix, 64) && validText(a.Suffix, 64)
}

func (m Mutation) validate() error {
	if m.PageID == "" || m.UserID == "" {
		return ErrInvalid
	}
	if m.Resolved != nil {
		if m.Revision <= 0 || m.ThreadID == "" || m.Body != "" || m.Anchor != nil || len(m.Mentions) > 0 {
			return ErrInvalid
		}
		return nil
	}
	if m.ThreadID == "" {
		if m.Anchor == nil || !m.Anchor.valid() || m.Version == "" || m.Revision != 0 {
			return ErrInvalid
		}
	} else if m.Anchor != nil || m.Revision <= 0 {
		return ErrInvalid
	}
	if strings.TrimSpace(m.Body) == "" || !validText(m.Body, 2000) || len(m.Mentions) > 50 ||
		len(m.RequestID) != 36 || uuid.Validate(m.RequestID) != nil || strings.ToLower(m.RequestID) != m.RequestID {
		return ErrInvalid
	}
	return nil
}

func word(b byte) bool {
	return b >= 'a' && b <= 'z' || b >= 'A' && b <= 'Z' || b >= '0' && b <= '9' || b == '_' || b == '@'
}

// Keep this boundary in sync with the composer. A chosen short name can
// become part of a different account name while editing. A final full stop
// is still punctuation, but ".name" continues an account name.
func continuesName(s string) bool {
	if len(s) > 0 && (s[0] == '.' || s[0] == '-') {
		s = s[1:]
	}
	r, _ := utf8.DecodeRuneInString(s)
	return r == '_' || r == '@' || unicode.IsLetter(r) || unicode.IsMark(r) || unicode.IsNumber(r)
}

func mentionsName(body, name string) bool {
	needle := "@" + name
	for start := 0; start < len(body); {
		i := strings.Index(body[start:], needle)
		if i < 0 {
			return false
		}
		i += start
		end := i + len(needle)
		if (i == 0 || !word(body[i-1])) && !continuesName(body[end:]) {
			return true
		}
		start = i + 1
	}
	return false
}

func (m Mutation) mentions(directory map[string]Member) ([]Member, error) {
	out := make([]Member, 0, len(m.Mentions))
	seen := make(map[string]bool)
	for _, id := range m.Mentions {
		member, ok := directory[id]
		if !ok || member.Username == "" || !mentionsName(m.Body, member.Username) {
			return nil, ErrMember
		}
		if !seen[id] {
			out = append(out, member)
			seen[id] = true
		}
	}
	return out, nil
}

func (s *Store) transaction(ctx context.Context, fn func(*sql.Tx) error) error {
	return s.withDB(func(db *sql.DB) error {
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			return err
		}
		defer func() { _ = tx.Rollback() }()
		if err = fn(tx); err != nil {
			return err
		}
		return tx.Commit()
	})
}

// The summary and the ordered messages are read from one consistent snapshot.
type queryer interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

func threads(ctx context.Context, q queryer, pageID, threadID string) ([]Thread, error) {
	rows, err := q.QueryContext(ctx, `SELECT t.id,t.anchor,t.resolved,t.revision,
 e.id,e.author_id,e.author_name,e.body,e.mentions,e.created_at
 FROM comment_threads t JOIN comment_events e ON e.thread_id=t.id
 WHERE t.page_id=? AND (?='' OR t.id=?) AND e.kind IN ('create','reply')
 ORDER BY t.updated_at DESC,t.id,e.revision`, pageID, threadID, threadID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]Thread, 0)
	for rows.Next() {
		var t Thread
		var msg Message
		var anchor, people string
		if err := rows.Scan(&t.ID, &anchor, &t.Resolved, &t.Revision, &msg.ID, &msg.Author.ID, &msg.Author.Username, &msg.Body, &people, &msg.CreatedAt); err != nil {
			return nil, err
		}
		if len(out) == 0 || out[len(out)-1].ID != t.ID {
			if err := json.Unmarshal([]byte(anchor), &t.Anchor); err != nil {
				return nil, err
			}
			out = append(out, t)
		}
		if err := json.Unmarshal([]byte(people), &msg.Mentions); err != nil {
			return nil, err
		}
		current := &out[len(out)-1]
		current.Messages = append(current.Messages, msg)
	}
	return out, rows.Err()
}

func (s *Store) List(ctx context.Context, pageID string) ([]Thread, error) {
	var result []Thread
	err := s.withDB(func(db *sql.DB) error {
		var err error
		result, err = threads(ctx, db, pageID, "")
		return err
	})
	return result, err
}

func getThread(ctx context.Context, tx *sql.Tx, pageID, id string) (Thread, error) {
	result, err := threads(ctx, tx, pageID, id)
	if err != nil {
		return Thread{}, err
	}
	if len(result) != 1 {
		return Thread{}, ErrMissing
	}
	return result[0], nil
}

func (s *Store) Apply(ctx context.Context, m Mutation, resolve func() (map[string]Member, error)) (Thread, error) {
	if err := m.validate(); err != nil {
		return Thread{}, err
	}
	encoded, err := json.Marshal(m)
	if err != nil {
		return Thread{}, err
	}
	fingerprint := fmt.Sprintf("%x", sha256.Sum256(encoded))
	var result Thread
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		// Read the active directory while serialized with user cleanup. If
		// an account disappears next, cleanup always runs after this commit.
		directory, err := resolve()
		if err != nil {
			return err
		}
		author, ok := directory[m.UserID]
		if !ok {
			return ErrInvalid
		}
		if m.Resolved == nil {
			// Replaying a lost response must neither duplicate a message nor act on
			// another account's request ID. Return the latest thread on exact replay.
			var oldID, hash string
			err := tx.QueryRowContext(ctx, `SELECT thread_id,request_hash FROM comment_events WHERE id=?`, m.RequestID).Scan(&oldID, &hash)
			if err == nil {
				if hash != fingerprint {
					return ErrStale
				}
				result, err = getThread(ctx, tx, m.PageID, oldID)
				return err
			}
			if !errors.Is(err, sql.ErrNoRows) {
				return err
			}
		}
		mentions, err := m.mentions(directory)
		if err != nil {
			return err
		}
		now := time.Now().UTC().Format("2006-01-02T15:04:05.000000000Z")
		var thread Thread
		kind := "create"
		if m.ThreadID == "" {
			anchor, err := json.Marshal(m.Anchor)
			if err != nil {
				return err
			}
			thread = Thread{ID: uuid.NewString(), Revision: 1, Anchor: *m.Anchor}
			if _, err = tx.ExecContext(ctx, `INSERT INTO comment_threads(id,page_id,anchor,revision,resolved,updated_at) VALUES(?,?,?,1,0,?)`, thread.ID, m.PageID, string(anchor), now); err != nil {
				return err
			}
		} else {
			thread, err = getThread(ctx, tx, m.PageID, m.ThreadID)
			if err != nil {
				return err
			}
			kind = "reply"
			switch {
			case m.Resolved != nil:
				if m.Revision != thread.Revision || *m.Resolved == thread.Resolved {
					return ErrStale
				}
				thread.Resolved = *m.Resolved
				kind = "resolved"
				if !thread.Resolved {
					kind = "reopened"
				}
				m.RequestID = uuid.NewString()
			case thread.Resolved:
				return ErrResolved
			case m.Revision != thread.Revision:
				// The UI may not have polled the last reply or reopen yet.
				// Exact retries were acknowledged before this check.
				return ErrStale
			}
			thread.Revision++
			if _, err = tx.ExecContext(ctx, `UPDATE comment_threads SET revision=?,resolved=?,updated_at=? WHERE id=?`, thread.Revision, thread.Resolved, now, thread.ID); err != nil {
				return err
			}
		}
		people, err := json.Marshal(mentions)
		if err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, `INSERT INTO comment_events(id,thread_id,revision,kind,author_id,author_name,body,mentions,created_at,request_hash)
 VALUES(?,?,?,?,?,?,?,?,?,?)`, m.RequestID, thread.ID, thread.Revision, kind, author.ID, author.Username, m.Body, string(people), now, fingerprint); err != nil {
			return err
		}

		recipients := make(map[string]string)
		for _, msg := range thread.Messages {
			recipients[msg.Author.ID] = kind
			for _, member := range msg.Mentions {
				recipients[member.ID] = kind
			}
		}
		for _, member := range mentions {
			recipients[member.ID] = "mention"
		}
		delete(recipients, author.ID)
		for id, reason := range recipients {
			if _, ok := directory[id]; !ok {
				continue
			}
			if _, err = tx.ExecContext(ctx, `INSERT INTO comment_notifications(user_id,event_id,reason) VALUES(?,?,?)`, id, m.RequestID, reason); err != nil {
				return err
			}
		}
		if m.Resolved == nil {
			thread.Messages = append(thread.Messages, Message{ID: m.RequestID, Author: author, Body: m.Body, Mentions: mentions, CreatedAt: now})
		}
		result = thread
		return nil
	})
	return result, err
}
