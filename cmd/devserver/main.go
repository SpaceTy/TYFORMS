package main

import (
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"tyforms/internal/frontend"
)

func main() {
	target, err := url.Parse("http://localhost:5099")
	if err != nil {
		log.Fatal(err)
	}

	proxy := httputil.NewSingleHostReverseProxy(target)
	files := frontend.Files("FrontEnd", true)

	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			proxy.ServeHTTP(w, r)
			return
		}

		files.ServeHTTP(w, r)
	})

	addr := ":5173"
	log.Printf("Frontend dev server on http://localhost%s (proxying /api to :5099)", addr)
	if err := http.ListenAndServe(addr, handler); err != nil {
		log.Fatal(err)
	}
}
