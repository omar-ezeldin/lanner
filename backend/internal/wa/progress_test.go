package wa

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestFilesAreCounted(t *testing.T) {
	var got int
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			w.Header().Set("Content-Length", "20971520")
			for range 20 {
				_, _ = w.Write(make([]byte, 1<<20))
				time.Sleep(12 * time.Millisecond)
			}
			return
		}
		// Slowly, as over a real line
		part := make([]byte, 1<<20)
		for {
			n, err := io.ReadFull(r.Body, part)
			got += n
			if err != nil {
				return
			}
			time.Sleep(12 * time.Millisecond)
		}
	}))
	defer server.Close()
	client := &http.Client{Transport: counting{http.DefaultTransport}}
	file := make([]byte, 30<<20)
	var steps []int
	ctx := withProgress(context.Background(), percent(func(p int) { steps = append(steps, p) }))
	post := func(ctx context.Context) {
		t.Helper()
		r, _ := http.NewRequestWithContext(ctx, http.MethodPost, server.URL, bytes.NewReader(file))
		answer, err := client.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		_ = answer.Body.Close()
	}
	post(ctx)
	if got != len(file) || len(steps) < 3 || steps[len(steps)-1] != 99 {
		t.Fatal(got, steps)
	}
	for i := 1; i < len(steps); i++ {
		if steps[i] <= steps[i-1] {
			t.Fatal("not forward", steps)
		}
	}
	// Nobody asked
	before := len(steps)
	post(context.Background())
	if len(steps) != before || got != 2*len(file) {
		t.Fatal(got, steps)
	}
	if fileTime(0) != 10*time.Minute || fileTime(1<<30) < 2*time.Hour {
		t.Fatal(fileTime(1 << 30))
	}
	// And one that comes in
	var in []int
	r, _ := http.NewRequestWithContext(withProgress(context.Background(), percent(func(p int) { in = append(in, p) })), http.MethodGet, server.URL, nil)
	answer, err := client.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	n, _ := io.Copy(io.Discard, answer.Body)
	_ = answer.Body.Close()
	if n != 20<<20 || len(in) < 3 || in[len(in)-1] != 99 {
		t.Fatal(n, in)
	}
}
