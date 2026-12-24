package wa

import (
	"context"
	"io"
	"net/http"
	"sync"
	"time"
)

type progressKey struct{}

// withProgress makes tell hear how much of a file has gone out or come in with this context.
func withProgress(ctx context.Context, tell func(sent, total int64)) context.Context {
	if tell == nil {
		return ctx
	}
	return context.WithValue(ctx, progressKey{}, tell)
}

// counting is the way to WhatsApp's file servers. It counts the file that leaves or comes, for those who asked with withProgress.
type counting struct{ http.RoundTripper }

func (c counting) RoundTrip(r *http.Request) (*http.Response, error) {
	tell, _ := r.Context().Value(progressKey{}).(func(sent, total int64))
	if tell == nil {
		return c.RoundTripper.RoundTrip(r)
	}
	if r.Body == nil || r.ContentLength <= 0 {
		answer, err := c.RoundTripper.RoundTrip(r)
		if err == nil && answer.StatusCode == http.StatusOK && answer.ContentLength > 0 {
			answer.Body = &countedBody{ReadCloser: answer.Body, total: answer.ContentLength, tell: tell}
		}
		return answer, err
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

// percent says each step once and not more often than every 100 ms. It stops at 99: it is whole when it has arrived and was checked.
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

// fileTime is how long a file may take: ten minutes, and what a slow line needs for its size (100 kB a second).
func fileTime(size int64) time.Duration {
	return 10*time.Minute + time.Duration(size/100_000)*time.Second
}
