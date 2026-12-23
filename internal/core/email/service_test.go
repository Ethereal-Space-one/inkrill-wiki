package email

import (
	"io"
	"mime"
	"mime/multipart"
	"net/mail"
	"strings"
	"testing"
)

// Exercise the same SMTP output that reaches a user's mail client. Both MIME
// alternatives must identify the same product as the subject.
func TestTransactionalEmailBrand(t *testing.T) {
	for _, tc := range []struct {
		name, subject, phrase, path string
	}{
		{"invite", "You've been invited to InkRill", "an InkRill instance", "/accept-invite"},
		{"reset", "Reset your InkRill password", "your InkRill password", "/reset-password"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			smtp := startFakeSMTPServer(t)
			host, port := splitHostPort(t, smtp.addr)
			svc := NewService(Config{Host: host, Port: port, From: "wiki@example.invalid", Security: SecurityNone})
			link := "https://wiki.example.invalid" + tc.path + "?token=fixture"
			send := svc.SendInviteEmail
			if tc.name == "reset" {
				send = svc.SendPasswordResetEmail
			}
			if err := send(t.Context(), "reader@example.invalid", link); err != nil {
				t.Fatal(err)
			}
			<-smtp.done
			msg, err := mail.ReadMessage(strings.NewReader(smtp.data))
			if err != nil {
				t.Fatal(err)
			}
			if got := msg.Header.Get("Subject"); got != tc.subject {
				t.Errorf("subject: got %q; want %q", got, tc.subject)
			}
			kind, params, err := mime.ParseMediaType(msg.Header.Get("Content-Type"))
			if err != nil || kind != "multipart/alternative" {
				t.Fatalf("expected multipart/alternative; got %q (%v)", kind, err)
			}
			parts := multipart.NewReader(msg.Body, params["boundary"])
			seen := map[string]bool{}
			for {
				part, err := parts.NextPart()
				if err == io.EOF {
					break
				}
				if err != nil {
					t.Fatal(err)
				}
				kind, _, err := mime.ParseMediaType(part.Header.Get("Content-Type"))
				if err != nil {
					t.Fatal(err)
				}
				body, err := io.ReadAll(part)
				if err != nil {
					t.Fatal(err)
				}
				s := string(body)
				if !strings.Contains(s, tc.phrase) || strings.Contains(s, "LeafWiki") || !strings.Contains(s, link) {
					t.Errorf("%s does not contain the expected product copy and action link", kind)
				}
				seen[kind] = true
			}
			if !seen["text/plain"] || !seen["text/html"] {
				t.Errorf("expected text and HTML alternatives, got %v", seen)
			}
		})
	}
}
