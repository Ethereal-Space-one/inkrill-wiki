package comments

import (
	"database/sql"
	"errors"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"
)

func directory(users map[string]Member) func() (map[string]Member, error) {
	return func() (map[string]Member, error) { return users, nil }
}

func discussion(t *testing.T) (*Store, Mutation, map[string]Member) {
	t.Helper()
	s, err := NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	directory := map[string]Member{
		"a": {ID: "a", Username: "Alice"},
		"b": {ID: "b", Username: "Bob"},
		"c": {ID: "c", Username: "陈 三"},
	}
	m := Mutation{UserID: "a", PageID: "p", RequestID: uuid.NewString(), Version: "v1",
		Anchor: &Anchor{Quote: "墨溪\n🖋", Prefix: "欢迎使用", Count: 2, Occurrence: 1, Start: 32},
		Body:   "请 @Bob 复核 @陈 三 的提议 @Alice", Mentions: []string{"b", "b", "c", "a"}}
	return s, m, directory
}

func inbox(t *testing.T, s *Store, id string) Inbox {
	t.Helper()
	in, err := s.Inbox(t.Context(), id, func(ids []string) (map[string]Page, error) {
		if len(ids) != 1 || ids[0] != "p" {
			t.Fatalf("unexpected page IDs: %v", ids)
		}
		return map[string]Page{"p": {Title: "已移动", Path: "/new/path"}}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return in
}

func TestCommentLifecycle(t *testing.T) {
	s, m, users := discussion(t)
	ctx := t.Context()
	apply := func(m Mutation) Thread {
		t.Helper()
		thread, err := s.Apply(ctx, m, directory(users))
		if err != nil {
			t.Fatal(err)
		}
		return thread
	}
	first := apply(m)
	if first.Revision != 1 || first.Resolved || first.Anchor != *m.Anchor || len(first.Messages) != 1 || len(first.Messages[0].Mentions) != 3 {
		t.Fatalf("create: %+v", first)
	}
	if in := inbox(t, s, "a"); len(in.Items) != 0 {
		t.Fatalf("self notification: %+v", in)
	}
	if in := inbox(t, s, "b"); in.Unread != 1 || in.Items[0].Kind != "mention" || in.Items[0].Actor != users["a"] || in.Items[0].Path != "/new/path" {
		t.Fatalf("mention: %+v", in)
	}

	reply := Mutation{ThreadID: first.ID, PageID: m.PageID, UserID: "b", Revision: first.Revision, RequestID: uuid.NewString(), Body: "已确认，@陈 三。", Mentions: []string{"c"}}
	wrong := reply
	wrong.PageID = "other"
	if _, err := s.Apply(ctx, wrong, directory(users)); !errors.Is(err, ErrMissing) {
		t.Fatalf("cross-page reply: %v", err)
	}
	second := apply(reply)
	if second.Revision != 2 || len(second.Messages) != 2 || second.Messages[1].Author != users["b"] {
		t.Fatalf("reply: %+v", second)
	}
	if in := inbox(t, s, "a"); in.Unread != 1 || in.Items[0].Kind != "reply" {
		t.Fatalf("reply notice: %+v", in)
	}
	if in := inbox(t, s, "c"); in.Unread != 2 || in.Items[0].Kind != "mention" {
		t.Fatalf("double notification: %+v", in)
	}

	resolve := Mutation{ThreadID: first.ID, PageID: m.PageID, UserID: "a", Resolved: new(true), Revision: first.Revision}
	if _, err := s.Apply(ctx, resolve, directory(users)); !errors.Is(err, ErrStale) {
		t.Fatalf("stale resolution: %v", err)
	}
	resolve.Revision = second.Revision
	third := apply(resolve)
	if third.Revision != 3 || !third.Resolved || len(third.Messages) != 2 {
		t.Fatalf("resolve: %+v", third)
	}
	if replay := apply(reply); replay.Revision != 3 || !replay.Resolved {
		t.Fatalf("retry after resolve: %+v", replay)
	}
	reply.RequestID = uuid.NewString()
	if _, err := s.Apply(ctx, reply, directory(users)); !errors.Is(err, ErrResolved) {
		t.Fatalf("resolved thread reply: %v", err)
	}
	resolve.Resolved = new(false)
	resolve.Revision = third.Revision
	if reopened := apply(resolve); reopened.Resolved || reopened.Revision != 4 {
		t.Fatalf("reopen: %+v", reopened)
	}
	if in := inbox(t, s, "b"); in.Unread != 3 || in.Items[0].Kind != "reopened" || in.Items[1].Kind != "resolved" {
		t.Fatalf("status notices: %+v", in)
	}

	if err := s.MarkRead(ctx, "b", []string{m.RequestID}); err != nil {
		t.Fatal(err)
	}
	if in := inbox(t, s, "b"); in.Unread != 2 || !in.Items[2].Read {
		t.Fatalf("read: %+v", in)
	}
	if in := inbox(t, s, "c"); in.Unread != 4 {
		t.Fatalf("markRead affected another inbox: %+v", in)
	}
	hidden, err := s.Inbox(ctx, "c", func([]string) (map[string]Page, error) { return map[string]Page{}, nil })
	if err != nil || len(hidden.Items) != 0 || hidden.Unread != 0 {
		t.Fatalf("trashed page: %+v %v", hidden, err)
	}
	if err := s.DeleteUserNotifications("b"); err != nil {
		t.Fatal(err)
	}
	delete(users, "b")
	apply(Mutation{ThreadID: first.ID, PageID: m.PageID, UserID: "c", Revision: 4, RequestID: uuid.NewString(), Body: "继续"})
	if in := inbox(t, s, "b"); len(in.Items) != 0 {
		t.Fatalf("deleted user: %+v", in)
	}
	if list, err := s.List(ctx, m.PageID); err != nil || len(list) != 1 || list[0].Messages[1].Author.Username != "Bob" {
		t.Fatalf("lost attribution: %+v %v", list, err)
	}
	if err := s.DeletePages([]string{m.PageID}); err != nil {
		t.Fatal(err)
	}
	if list, err := s.List(ctx, m.PageID); err != nil || len(list) != 0 {
		t.Fatalf("purge: %+v %v", list, err)
	}
	if in := inbox(t, s, "c"); len(in.Items) != 0 {
		t.Fatalf("orphaned notices: %+v", in)
	}
}

func TestCommentValidation(t *testing.T) {
	s, base, users := discussion(t)
	for _, test := range []struct {
		name   string
		change func(*Mutation)
		want   error
	}{
		{"empty", func(m *Mutation) { m.Body = " \n" }, ErrInvalid},
		{"long", func(m *Mutation) { m.Body = strings.Repeat("🍃", 1001) }, ErrInvalid},
		{"blank quote", func(m *Mutation) { m.Anchor.Quote = "\t" }, ErrInvalid},
		{"long quote", func(m *Mutation) { m.Anchor.Quote = strings.Repeat("🍃", 501) }, ErrInvalid},
		{"long prefix", func(m *Mutation) { m.Anchor.Prefix = strings.Repeat("水", 65) }, ErrInvalid},
		{"position", func(m *Mutation) { m.Anchor.Start = -1 }, ErrInvalid},
		{"occurrence", func(m *Mutation) { m.Anchor.Occurrence = 2 }, ErrInvalid},
		{"missing version", func(m *Mutation) { m.Version = "" }, ErrInvalid},
		{"invalid request ID", func(m *Mutation) { m.RequestID = "malformed" }, ErrInvalid},
		{"unknown member", func(m *Mutation) { m.Mentions = []string{"missing"} }, ErrMember},
		{"hidden mention", func(m *Mutation) { m.Mentions = []string{"b"}; m.Body = "请复核" }, ErrMember},
		{"email", func(m *Mutation) { m.Mentions = []string{"b"}; m.Body = "name@Bob" }, ErrMember},
		{"joined mentions", func(m *Mutation) { m.Mentions = []string{"b"}; m.Body = "@@Bob" }, ErrMember},
		{"longer Chinese name", func(m *Mutation) { m.Mentions = []string{"c"}; m.Body = "@陈 三丰" }, ErrMember},
		{"hyphenated name", func(m *Mutation) { m.Mentions = []string{"b"}; m.Body = "@Bob-smith" }, ErrMember},
		{"dotted name", func(m *Mutation) { m.Mentions = []string{"b"}; m.Body = "@Bob.smith" }, ErrMember},
		{"longer name", func(m *Mutation) { m.Mentions = []string{"b"}; m.Body = "@Bob2" }, ErrMember},
	} {
		t.Run(test.name, func(t *testing.T) {
			m, a := base, *base.Anchor
			m.Anchor = &a
			m.RequestID = uuid.NewString()
			test.change(&m)
			if _, err := s.Apply(t.Context(), m, directory(users)); !errors.Is(err, test.want) {
				t.Fatalf("got %v, want %v", err, test.want)
			}
		})
	}
	if list, err := s.List(t.Context(), "p"); err != nil || len(list) != 0 {
		t.Fatalf("persisted invalid posts: %+v %v", list, err)
	}
}

func TestCommentAtomicRetryAndConflict(t *testing.T) {
	s, m, users := discussion(t)
	ctx := t.Context()
	exec := func(query string) {
		t.Helper()
		err := s.withDB(func(db *sql.DB) error { _, err := db.Exec(query); return err })
		if err != nil {
			t.Fatal(err)
		}
	}
	exec("CREATE TRIGGER fail BEFORE INSERT ON comment_notifications BEGIN SELECT RAISE(ABORT,'failure'); END")
	if _, err := s.Apply(ctx, m, directory(users)); err == nil {
		t.Fatal("failed notifications should roll back the entire thread")
	}
	if list, err := s.List(ctx, m.PageID); err != nil || len(list) != 0 {
		t.Fatalf("partial write: %+v %v", list, err)
	}
	exec("DROP TRIGGER fail")
	var group sync.WaitGroup
	for range 8 {
		group.Go(func() {
			if _, err := s.Apply(ctx, m, directory(users)); err != nil {
				t.Error(err)
			}
		})
	}
	group.Wait()
	if list, err := s.List(ctx, m.PageID); err != nil || len(list) != 1 || len(list[0].Messages) != 1 {
		t.Fatalf("duplicate: %+v %v", list, err)
	}
	if in := inbox(t, s, "b"); in.Unread != 1 {
		t.Fatalf("duplicate notices: %+v", in)
	}
	m.UserID = "b"
	if _, err := s.Apply(ctx, m, directory(users)); !errors.Is(err, ErrStale) {
		t.Fatalf("another user's request ID: %v", err)
	}
}

func TestCommentInboxBacklog(t *testing.T) {
	s, m, users := discussion(t)
	ctx := t.Context()
	for range inboxSize + 1 {
		m.RequestID = uuid.NewString()
		if _, err := s.Apply(ctx, m, directory(users)); err != nil {
			t.Fatal(err)
		}
	}
	in := inbox(t, s, "b")
	if len(in.Items) != inboxSize || in.Unread != inboxSize+1 {
		t.Fatalf("items %d, unread %d", len(in.Items), in.Unread)
	}
	var ids []string
	for _, notice := range in.Items {
		ids = append(ids, notice.ID)
	}
	if err := s.MarkRead(ctx, "b", ids); err != nil {
		t.Fatal(err)
	}
	if in = inbox(t, s, "b"); in.Unread != 1 || in.Items[0].Read {
		t.Fatal("last unread notice unreachable")
	}
}

func TestCommentReplyRequiresSeenRevision(t *testing.T) {
	s, create, users := discussion(t)
	ctx := t.Context()
	thread, err := s.Apply(ctx, create, directory(users))
	if err != nil {
		t.Fatal(err)
	}
	reply := Mutation{PageID: create.PageID, ThreadID: thread.ID, Revision: thread.Revision, UserID: "b", RequestID: uuid.NewString(), Body: "新安排"}
	if _, err = s.Apply(ctx, reply, directory(users)); err != nil {
		t.Fatal(err)
	}
	unseen := reply
	unseen.UserID = "c"
	unseen.RequestID = uuid.NewString()
	unseen.Body = "@Bob 旧安排"
	unseen.Mentions = []string{"b"}
	if _, err = s.Apply(ctx, unseen, directory(users)); !errors.Is(err, ErrStale) {
		t.Fatalf("reply without reviewing an intervening post: %v", err)
	}
	if in := inbox(t, s, "b"); in.Unread != 1 {
		t.Fatal("stale reply created an extra notification")
	}
	unseen.Revision = 2
	if _, err = s.Apply(ctx, unseen, directory(users)); err != nil {
		t.Fatal(err)
	}
	replay, err := s.Apply(ctx, reply, directory(users))
	if err != nil || replay.Revision != 3 || len(replay.Messages) != 3 {
		t.Fatalf("replay duplicated a reply: %+v %v", replay, err)
	}
}

func TestCommentConcurrentReplyAndResolve(t *testing.T) {
	s, create, users := discussion(t)
	ctx := t.Context()
	thread, err := s.Apply(ctx, create, directory(users))
	if err != nil {
		t.Fatal(err)
	}
	// Either a reply changes the revision first or resolution closes the
	// discussion. Neither action can silently supersede the other.
	reply := Mutation{PageID: create.PageID, ThreadID: thread.ID, UserID: "b", Revision: thread.Revision, RequestID: uuid.NewString(), Body: "先等等"}
	resolve := Mutation{PageID: create.PageID, ThreadID: thread.ID, UserID: "a", Resolved: new(true), Revision: thread.Revision}
	var replyErr, resolveErr error
	var group sync.WaitGroup
	group.Go(func() { _, replyErr = s.Apply(ctx, reply, directory(users)) })
	group.Go(func() { _, resolveErr = s.Apply(ctx, resolve, directory(users)) })
	group.Wait()
	list, err := s.List(ctx, create.PageID)
	if err != nil || len(list) != 1 || list[0].Revision != 2 {
		t.Fatalf("inconsistent update: %+v %v", list, err)
	}
	if list[0].Resolved {
		if resolveErr != nil || !errors.Is(replyErr, ErrResolved) || len(list[0].Messages) != 1 {
			t.Fatalf("unexpected reply to resolved discussion: %+v reply %v resolve %v", list, replyErr, resolveErr)
		}
	} else if replyErr != nil || !errors.Is(resolveErr, ErrStale) || len(list[0].Messages) != 2 {
		t.Fatalf("lost reply: %+v reply %v resolve %v", list, replyErr, resolveErr)
	}
}
