package wa

import (
	"context"
	"io"
	"net/http"
	"sync"
	"time"
)

type progressKey struct{}

// withProgress makes tell hear how much of what is uploaded with this context has gone out.
func withProgress(ctx context.Context, tell func(sent, total int64)) context.Context {
	if tell == nil {
		return ctx
	}
	return context.WithValue(ctx, progressKey{}, tell)
}

// counting is the way to WhatsApp's file servers. It counts what leaves, for those who asked with withProgress.
type counting struct{ http.RoundTripper }

func (c counting) RoundTrip(r *http.Request) (*http.Response, error) {
	tell, _ := r.Context().Value(progressKey{}).(func(sent, total int64))
	if tell == nil || r.Body == nil || r.ContentLength <= 0 {
		return c.RoundTripper.RoundTrip(r)
	}
	counted := r.Clone(r.Context())
	counted.Body = &countedBody{ReadCloser: r.Body, total: r.ContentLength, tell: tell}
	if again := r.GetBody; again != nil {
		// Begun once more on a new connection: from nothing
		counted.GetBody = func() (io.ReadCloser, error) {
			body, err := again()
			if err != nil {
				return nil, err
			}
			return &countedBody{ReadCloser: body, total: r.ContentLength, tell: tell}, nil
		}
	}
	return c.RoundTripper.RoundTrip(counted)
}

type countedBody struct {
	io.ReadCloser
	sent, total int64
	tell        func(sent, total int64)
}

func (b *countedBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	if n > 0 {
		b.sent += int64(n)
		b.tell(b.sent, b.total)
	}
	return n, err
}

// percent says each step once and not more often than every 100 ms. It stops at 99: only WhatsApp's answer makes it whole.
func percent(say func(int)) func(sent, total int64) {
	var mu sync.Mutex
	last, at := -1, time.Time{}
	return func(sent, total int64) {
		mu.Lock()
		defer mu.Unlock()
		now := min(99, int(sent*100/total))
		if now == last || (now < 99 && time.Since(at) < 100*time.Millisecond) {
			return
		}
		last, at = now, time.Now()
		say(now)
	}
}

// uploadTime is how long a message may take: ten minutes, and for its file what a slow line needs (100 kB a second).
func uploadTime(size int) time.Duration {
	return 10*time.Minute + time.Duration(size/100_000)*time.Second
}
