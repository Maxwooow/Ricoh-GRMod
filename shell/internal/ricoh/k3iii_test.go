package ricoh

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestK3IIIPinnedRelease(t *testing.T) {
	c := &Client{Base: "https://example.test"}
	rel, err := c.Latest(context.Background(), "K3III")
	if err != nil {
		t.Fatalf("Latest(K3III): %v", err)
	}
	if rel.Version != "2.20" || rel.File != "k3III_v220.zip" || rel.Size != 32799443 {
		t.Fatalf("unexpected release: %+v", rel)
	}
	if rel.URL != "https://example.test/english/support/digital/firmware/k3III_v220.zip" {
		t.Fatalf("unexpected URL: %s", rel.URL)
	}
	if rel.Page != "https://example.test/english/support/digital/k-3-3.html" {
		t.Fatalf("unexpected Page: %s", rel.Page)
	}
	if len(rel.SHA256) != 64 {
		t.Fatalf("expected 64-hex SHA256, got %q", rel.SHA256)
	}
	if IsPinned("K3III") {
		t.Fatalf("K3III should not be treated as a GR III/IIIx site-scraped pin")
	}
}

func TestK3IIIDownloadAndUnpack(t *testing.T) {
	var zbuf bytes.Buffer
	zw := zip.NewWriter(&zbuf)
	fw, err := zw.Create("k3III_v220/fwdc233b.bin")
	if err != nil {
		t.Fatal(err)
	}
	payload := []byte("K3III-TEST-FIRMWARE")
	if _, err := fw.Write(payload); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	archive := zbuf.Bytes()
	sum := sha256.Sum256(archive)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/english/support/digital/firmware/k3III_v220.zip" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/zip")
		_, _ = w.Write(archive)
	}))
	defer srv.Close()

	c := &Client{Base: srv.URL, HTTP: srv.Client()}
	rel, err := c.Latest(context.Background(), "K3III")
	if err != nil {
		t.Fatal(err)
	}
	// Mismatched checksum must fail with ErrChecksum.
	if _, _, err := c.Download(context.Background(), rel, nil); !errors.Is(err, ErrChecksum) {
		t.Fatalf("expected ErrChecksum for mismatched test archive, got %v", err)
	}
	// Matching checksum unpacks fwdc233b.bin.
	rel.SHA256 = hex.EncodeToString(sum[:])
	name, data, err := c.Download(context.Background(), rel, nil)
	if err != nil {
		t.Fatalf("Download: %v", err)
	}
	if name != "fwdc233b.bin" || !bytes.Equal(data, payload) {
		t.Fatalf("unexpected unpack: name=%q data=%q", name, data)
	}
}
