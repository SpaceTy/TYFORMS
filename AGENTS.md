# AGENTS.md

Minecraft SMP application system ("tyforms"): Go backend serving a JSON API plus dependency-free vanilla HTML/CSS/JS pages from `wwwroot/`, fronted by Caddy. Satellite apps in this repo: `vote/` and `rules/` (plain static HTML), `wordle/` (standalone Node/Express service on :3000).

## Commands

- Backend: `make build-backend` (binary `./tyforms`), `make run-backend` (uses `air` hot-reload per `.air.toml` if installed, else runs the binary directly).
- Frontend: plain static files in `FrontEnd/` (no npm, Vite, or Tailwind). `make dev-frontend` runs a small Go dev server on :5173 that proxies `/api` to :5099 (run the backend alongside it). `make build-frontend` copies `FrontEnd/` into `wwwroot/` (gitignored).
- Format: `make fmt`. Tests: `make test` (`go test -tags sqlite_fts5 ./...`) — no test files exist yet. The `sqlite_fts5` build tag is required (search uses an FTS5 trigram index).
- Wordle: `make run-wordle` / `make dev-wordle` (nodemon).

## Architecture

- Entry `cmd/webserver/main.go` → routes registered on the default mux → `internal/handlers/application_handler.go` → `internal/database/sqlite_store.go`. Schema lives in `internal/database/migrations/*.sql` (embedded and applied in filename order at startup, tracked in `schema_migrations`; never edit an applied migration, add a new one). Tables: `applications`, `admins`, `admin_sessions`, `change_log`, `application_questions`, `application_answers`, `discord_*`; search uses the `applications_fts` FTS5 trigram index (kept in sync by triggers).
- Application questions are admin-configurable (`/admin/questions`, `POST /api/application/questions*`): built-in questions map to fixed `applications` columns (label/required/enabled/order editable; `minecraftUsername` always required/enabled), while custom questions (`text`/`textarea`/`number`/`boolean`) store answers in `application_answers` and are returned as `answers` on applications. Both the web form (`FrontEnd/js/views/application.js`) and Discord bot read the enabled question set; the bot skips `discordUsername`/`joinedDiscord`. Admin/session logic lives in `internal/database/admin_store.go`, change tree in `internal/database/change_log.go`; auth + admin-account endpoints in `internal/handlers/admin_handler.go`.
- All API endpoints are POST-only, under `/api/application/*` and `/api/auth/*`. Admin endpoints accept either a session token or the legacy config password in the JSON body; frontend helper is `FrontEnd/js/api.js` (fetch-based), tokens kept in `localStorage` (`adminToken` + `adminRefreshToken`, auto-refreshed on 401/proactively).
- Login: `POST /api/auth/login` with `{username, password}`; an empty username validates the legacy config password and logs in as the root admin. Session endpoints: `refresh` (rotates), `logout`, `validate`. Admin-account management: `POST /api/auth/admins/{list,create,delete,password}`.
- Admin accounts live in the `admins` table (bcrypt hashes); a seed root admin account is created from the config credentials on first startup (`admin.username` + `admin.password`, defaults `admin`/`admin123`). Sessions are persisted in `admin_sessions` (access 1h + refresh 30d, refresh rotates) and survive restarts. Every mutation is recorded in the `change_log` tree with the acting admin; per-application history: `POST /api/application/history`, global feed: `POST /api/application/changes`.
- Each frontend page links to its own module in `FrontEnd/js/views/`. The markup lives in `FrontEnd/index.html`, `FrontEnd/thank-you.html`, `FrontEnd/admin.html`, and `FrontEnd/admin/*.html`. Shared UI is in `FrontEnd/js/ui.js` and `FrontEnd/js/components.js`; styling is in `FrontEnd/css/styles.css`. `internal/frontend/files.go` and `Caddyfile` serve pages at extensionless URLs.
- Search + pagination run in SQL: `GET`-style filtering is done via `SearchApplications(query, fields, page, pageSize)` in `internal/database/sqlite_store.go` against the FTS5 trigram index (search fields are whitelisted in `internal/handlers/application_handler.go`).
- Discord bot: `internal/discord/bot.go` starts only when `discord.bot_token` is set in config. It registers `/apply`, opens a DM and asks the application questions one at a time, persists in-progress DM sessions in `discord_application_sessions`, and creates the application (linked in `discord_applications`) through the shared store with a `discord-bot` change-log actor. Requires the Direct Messages intent; optional `discord.guild_id` (instant guild command registration) and `discord.notify_channel_id` (new-application notification).
- `import_csv.go` is a second `package main` at the repo root — a one-off CSV importer expecting `applications.csv` in cwd. Build the server explicitly (`go build -tags sqlite_fts5 -o tyforms ./cmd/webserver`); `go build ./...` builds all three mains (root importer, webserver, and `cmd/devserver`).

## Gotchas

- Port `:5099` is hardcoded in `main.go` (`http.ListenAndServe`); `server.port` in config is loaded but ignored.
- Config: `config.yaml` in cwd (gitignored, same dir the binary runs from); defaults are db `applications.db` + root admin `admin`/`admin123`. `admin.username` sets the root admin name used for seeding and for legacy password-only logins. Air runs with `APP_ENV=dev APP_USER=air`.
- `mattn/go-sqlite3` requires cgo (a C compiler must be installed).
- The `tyforms` binary is tracked in git — stale build output, not a source file. Rebuild (`make build-backend`) after backend changes and restart: an outdated running binary has no new `/api/*` routes, so requests fall through to the frontend handler and return `index.html` HTML instead of JSON.
- Desktop (`views/admin.js`) and mobile (`views/mobile-admin.js`) admin panels are separate near-duplicate implementations; admin UI changes usually need both.
- Caddyfile maps: apply.tysmp.com → :5099 API + `wwwroot/` pages; vote/rules.tysmp.com → static dirs; wordle.tysmp.com → :3000 API + `wordle/public`.
- `howtousepteroapi.md` is reference notes for the Pterodactyl API (controlling the Minecraft server), not part of the app.
