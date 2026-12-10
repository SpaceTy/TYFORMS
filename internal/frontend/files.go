package frontend

import (
	"io/fs"
	"net/http"
	"os"
	"path"
	"strings"
)

// Files serves standalone HTML pages at extensionless URLs and serves assets as-is.
func Files(dir string, dev bool) http.Handler {
	files := os.DirFS(dir)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case dev:
			w.Header().Set("Cache-Control", "no-store")
		case strings.HasPrefix(r.URL.Path, "/assets/"):
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		default:
			w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		}

		name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		for _, candidate := range []string{name + ".html", name} {
			if info, err := fs.Stat(files, candidate); err == nil && !info.IsDir() {
				http.ServeFileFS(w, r, files, candidate)
				return
			}
		}
		http.ServeFileFS(w, r, files, "index.html")
	})
}
