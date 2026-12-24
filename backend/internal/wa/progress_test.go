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

func TestUploadIsCounted(t *testing.T) {
	var got int
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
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
	if uploadTime(0) != 10*time.Minute || uploadTime(1<<30) < 2*time.Hour {
		t.Fatal(uploadTime(1 << 30))
	}
}
