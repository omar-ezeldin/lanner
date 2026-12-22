package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/server"
	"github.com/omar-ezeldin/lanner/backend/internal/wa"
)

func main() {
	var (
		addr     = flag.String("addr", server.DefaultAddr, "loopback listen address for HTTP + WebSocket server")
		dataDir  = flag.String("data-dir", "./lanner-data", "root directory for isolated per-account storage")
		token    = flag.String("token", "", "optional Bearer auth token (HTTP Authorization header & /ws?token=)")
		seedDemo = flag.Bool("seed-demo", false, "seed Personal & Work demo accounts with English + Arabic RTL fixture threads")
	)
	flag.Parse()

	mgr, err := wa.NewManager(*dataDir, wa.WithClientFactory(wa.NewWhatsmeowClientFactory(wa.ClientOptions{})))
	if err != nil {
		log.Fatalf("lannerd: failed to initialize account manager: %v", err)
	}

	if *seedDemo {
		if err := mgr.SeedDemo(); err != nil {
			_ = mgr.Close()
			log.Fatalf("lannerd: failed to seed demo data: %v", err)
		}
		log.Printf("lannerd: seeded demo accounts in %s", mgr.DataDir())
	}

	srv := server.New(mgr, server.Config{
		Addr:      *addr,
		AuthToken: *token,
	})

	httpServer := &http.Server{
		Addr:              *addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	sigCtx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	errCh := make(chan error, 1)
	go func() {
		log.Printf("lannerd listening on http://%s (ws://%s/ws) dataDir=%s auth=%t",
			*addr, *addr, mgr.DataDir(), *token != "")
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case err := <-errCh:
		if err != nil {
			srv.Close()
			_ = mgr.Close()
			log.Fatalf("lannerd: HTTP server failed: %v", err)
		}
	case <-sigCtx.Done():
		log.Printf("lannerd: shutdown signal received; draining connections and checkpointing SQLite WAL...")
	}

	srv.Close()

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := httpServer.Shutdown(shutdownCtx); err != nil {
		log.Printf("lannerd: HTTP shutdown warning: %v", err)
	}
	if err := mgr.Close(); err != nil {
		log.Printf("lannerd: manager close warning: %v", err)
	}
	log.Printf("lannerd: clean shutdown complete")
}
