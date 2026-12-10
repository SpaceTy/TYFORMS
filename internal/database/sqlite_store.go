package database

import (
	"database/sql"
	"fmt"
	"log"
	"strings"
	"time"
	"tyforms/internal/models"

	_ "github.com/mattn/go-sqlite3"
	"golang.org/x/crypto/bcrypt"
)

// SeedAdminUsername is the default username of the admin account seeded from config
const SeedAdminUsername = "admin"

// SQLiteStore handles all database operations
type SQLiteStore struct {
	db *sql.DB
}

// NewSQLiteStore creates a new SQLiteStore instance
func NewSQLiteStore(dbPath string) (*SQLiteStore, error) {
	db, err := sql.Open("sqlite3", dbPath)
	if err != nil {
		return nil, fmt.Errorf("error opening database: %w", err)
	}

	// Create tables if they don't exist
	if err := createTables(db); err != nil {
		return nil, fmt.Errorf("error creating tables: %w", err)
	}

	return &SQLiteStore{db: db}, nil
}

// createTables creates the necessary tables in the database
func createTables(db *sql.DB) error {
	queries := []string{
		`CREATE TABLE IF NOT EXISTS applications (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			discord_username TEXT NOT NULL,
			minecraft_username TEXT NOT NULL UNIQUE,
			age INTEGER NOT NULL,
			favorite_about_minecraft TEXT NOT NULL,
			understanding_of_smp TEXT NOT NULL,
			joined_discord BOOLEAN NOT NULL,
			submission_date DATETIME NOT NULL,
			is_reviewed BOOLEAN NOT NULL DEFAULT FALSE,
			reviewed_at DATETIME,
			review_notes TEXT,
			acceptance_status TEXT NOT NULL DEFAULT 'pending'
		)`,
		`CREATE TABLE IF NOT EXISTS admins (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			username TEXT NOT NULL UNIQUE,
			password_hash TEXT NOT NULL,
			created_at DATETIME NOT NULL,
			is_active BOOLEAN NOT NULL DEFAULT TRUE,
			can_manage_admins BOOLEAN NOT NULL DEFAULT FALSE
		)`,
		`CREATE TABLE IF NOT EXISTS admin_sessions (
			token TEXT PRIMARY KEY,
			admin_id INTEGER NOT NULL,
			kind TEXT NOT NULL DEFAULT 'access',
			created_at DATETIME NOT NULL,
			expires_at DATETIME NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin ON admin_sessions(admin_id)`,
		`CREATE TABLE IF NOT EXISTS change_log (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			application_id INTEGER NOT NULL,
			parent_id INTEGER,
			root_id INTEGER,
			admin_id INTEGER,
			admin_username TEXT NOT NULL,
			action TEXT NOT NULL,
			changes TEXT NOT NULL,
			created_at DATETIME NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_change_log_application ON change_log(application_id)`,
		`CREATE INDEX IF NOT EXISTS idx_change_log_root ON change_log(root_id)`,
		// Full-text search index over the searchable application columns. The
		// trigram tokenizer makes substring LIKE queries indexable (including
		// short numeric IDs), which replaces the old in-Go fuzzy matcher.
		`CREATE VIRTUAL TABLE IF NOT EXISTS applications_fts USING fts5(
			discord_username,
			minecraft_username,
			favorite_about_minecraft,
			understanding_of_smp,
			id,
			content='applications',
			content_rowid='id',
			tokenize='trigram'
		)`,
		// Keep the FTS index in sync with the applications table.
		`CREATE TRIGGER IF NOT EXISTS applications_fts_ai AFTER INSERT ON applications BEGIN
			INSERT INTO applications_fts(rowid, discord_username, minecraft_username, favorite_about_minecraft, understanding_of_smp, id)
			VALUES (new.id, new.discord_username, new.minecraft_username, new.favorite_about_minecraft, new.understanding_of_smp, new.id);
		END`,
		`CREATE TRIGGER IF NOT EXISTS applications_fts_ad AFTER DELETE ON applications BEGIN
			INSERT INTO applications_fts(applications_fts, rowid, discord_username, minecraft_username, favorite_about_minecraft, understanding_of_smp, id)
			VALUES ('delete', old.id, old.discord_username, old.minecraft_username, old.favorite_about_minecraft, old.understanding_of_smp, old.id);
		END`,
		`CREATE TRIGGER IF NOT EXISTS applications_fts_au AFTER UPDATE ON applications BEGIN
			INSERT INTO applications_fts(applications_fts, rowid, discord_username, minecraft_username, favorite_about_minecraft, understanding_of_smp, id)
			VALUES ('delete', old.id, old.discord_username, old.minecraft_username, old.favorite_about_minecraft, old.understanding_of_smp, old.id);
			INSERT INTO applications_fts(rowid, discord_username, minecraft_username, favorite_about_minecraft, understanding_of_smp, id)
			VALUES (new.id, new.discord_username, new.minecraft_username, new.favorite_about_minecraft, new.understanding_of_smp, new.id);
		END`,
	}

	// Remember whether the FTS table already existed so pre-existing rows are
	// indexed exactly once (on the upgrade that introduces the index).
	var ftsExists bool
	if err := db.QueryRow(`SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'applications_fts')`).Scan(&ftsExists); err != nil {
		return fmt.Errorf("error checking for search index: %w", err)
	}

	for _, query := range queries {
		if _, err := db.Exec(query); err != nil {
			return fmt.Errorf("error executing table creation: %w", err)
		}
	}

	if !ftsExists {
		if _, err := db.Exec(`INSERT INTO applications_fts(applications_fts) VALUES ('rebuild')`); err != nil {
			return fmt.Errorf("error building search index: %w", err)
		}
	}

	// Add can_manage_admins to databases created before the column existed
	// (a no-op when the column is already present)
	if _, err := db.Exec(`ALTER TABLE admins ADD COLUMN can_manage_admins BOOLEAN NOT NULL DEFAULT FALSE`); err != nil &&
		!strings.Contains(err.Error(), "duplicate column name") {
		return fmt.Errorf("error adding can_manage_admins column: %w", err)
	}
	return nil
}

// EnsureSeedAdmin seeds the initial root admin account using the configured
// username and admin password when no admin accounts exist yet. This keeps
// existing deployments working after the upgrade.
func (s *SQLiteStore) EnsureSeedAdmin(username, password string) error {
	log.Printf("[SEED] EnsureSeedAdmin called for username=%q", username)
	if username == "" || password == "" {
		log.Printf("[SEED] Skipping seed: username or password is empty")
		return nil
	}

	var count int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM admins`).Scan(&count); err != nil {
		return fmt.Errorf("error counting admins: %w", err)
	}
	log.Printf("[SEED] Found %d existing admin accounts", count)

	if count > 0 {
		// The root admin always retains admin-management permission
		if _, err := s.db.Exec(`UPDATE admins SET can_manage_admins = TRUE WHERE username = ?`, username); err != nil {
			return fmt.Errorf("error ensuring root admin permissions: %w", err)
		}
		log.Printf("[SEED] Ensured root admin %q has can_manage_admins=TRUE", username)
		return nil
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return fmt.Errorf("error hashing seed admin password: %w", err)
	}

	_, err = s.db.Exec(
		`INSERT INTO admins (username, password_hash, created_at, is_active, can_manage_admins) VALUES (?, ?, ?, TRUE, TRUE)`,
		username, string(hash), time.Now().UTC(),
	)
	if err != nil {
		return fmt.Errorf("error creating seed admin: %w", err)
	}

	log.Printf("[SEED] Seeded initial root admin account %q", username)
	return nil
}

// CreateApplication inserts a new application into the database
func (s *SQLiteStore) CreateApplication(app *models.MinecraftApplication) error {
	log.Printf("Preparing to insert application for user: %s", app.MinecraftUsername)

	query := `
	INSERT INTO applications (
		discord_username, minecraft_username, age, favorite_about_minecraft,
		understanding_of_smp, joined_discord, submission_date, is_reviewed,
		acceptance_status
	) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`

	log.Printf("Executing database query")
	result, err := s.db.Exec(query,
		app.DiscordUsername,
		app.MinecraftUsername,
		app.Age,
		app.FavoriteAboutMinecraft,
		app.UnderstandingOfSMP,
		app.JoinedDiscord,
		app.SubmissionDate,
		app.IsReviewed,
		app.AcceptanceStatus,
	)
	if err != nil {
		log.Printf("Database error during Exec: %v", err)
		return fmt.Errorf("error creating application: %w", err)
	}

	log.Printf("Getting last insert ID")
	id, err := result.LastInsertId()
	if err != nil {
		log.Printf("Error getting last insert ID: %v", err)
		return fmt.Errorf("error getting last insert ID: %w", err)
	}

	app.ID = int(id)
	log.Printf("Successfully created application with ID: %d", app.ID)
	return nil
}

// HasNewApplicationsSince reports whether any application was submitted after the given time
func (s *SQLiteStore) HasNewApplicationsSince(since time.Time) (bool, error) {
	var exists bool
	err := s.db.QueryRow(
		"SELECT EXISTS(SELECT 1 FROM applications WHERE submission_date > ?)",
		since,
	).Scan(&exists)
	if err != nil {
		return false, fmt.Errorf("error checking for new applications: %w", err)
	}
	return exists, nil
}

// GetApplication retrieves an application by ID
func (s *SQLiteStore) GetApplication(id int) (*models.MinecraftApplication, error) {
	query := `SELECT * FROM applications WHERE id = ?`
	app := &models.MinecraftApplication{}

	err := s.db.QueryRow(query, id).Scan(
		&app.ID,
		&app.DiscordUsername,
		&app.MinecraftUsername,
		&app.Age,
		&app.FavoriteAboutMinecraft,
		&app.UnderstandingOfSMP,
		&app.JoinedDiscord,
		&app.SubmissionDate,
		&app.IsReviewed,
		&app.ReviewedAt,
		&app.ReviewNotes,
		&app.AcceptanceStatus,
	)
	if err != nil {
		return nil, fmt.Errorf("error getting application: %w", err)
	}

	return app, nil
}

// GetAllApplications retrieves all applications
func (s *SQLiteStore) GetAllApplications() ([]*models.MinecraftApplication, error) {
	query := `SELECT * FROM applications`
	rows, err := s.db.Query(query)
	if err != nil {
		return nil, fmt.Errorf("error querying applications: %w", err)
	}
	defer rows.Close()

	var applications []*models.MinecraftApplication
	for rows.Next() {
		app := &models.MinecraftApplication{}
		err := rows.Scan(
			&app.ID,
			&app.DiscordUsername,
			&app.MinecraftUsername,
			&app.Age,
			&app.FavoriteAboutMinecraft,
			&app.UnderstandingOfSMP,
			&app.JoinedDiscord,
			&app.SubmissionDate,
			&app.IsReviewed,
			&app.ReviewedAt,
			&app.ReviewNotes,
			&app.AcceptanceStatus,
		)
		if err != nil {
			return nil, fmt.Errorf("error scanning application: %w", err)
		}
		applications = append(applications, app)
	}

	return applications, nil
}

// searchableColumns maps the API field names to the indexed application columns.
var searchableColumns = map[string]string{
	"discordUsername":        "discord_username",
	"minecraftUsername":      "minecraft_username",
	"favoriteAboutMinecraft": "favorite_about_minecraft",
	"understandingOfSMP":     "understanding_of_smp",
	"id":                     "id",
}

// searchableColumnOrder is the default field set when no fields are supplied.
var searchableColumnOrder = []string{
	"discordUsername",
	"minecraftUsername",
	"favoriteAboutMinecraft",
	"understandingOfSMP",
	"id",
}

// applicationSelectColumns is the explicit projection used when scanning rows.
const applicationSelectColumns = `a.id, a.discord_username, a.minecraft_username, a.age,
	a.favorite_about_minecraft, a.understanding_of_smp, a.joined_discord,
	a.submission_date, a.is_reviewed, a.reviewed_at, a.review_notes,
	a.acceptance_status`

// buildSearchFilter builds the SQL condition and arguments for a full-text
// substring search over the selected fields. When the query contains LIKE
// wildcards an ESCAPE clause is added (which makes the trigram index unusable,
// as SQLite cannot optimize escaped patterns); ordinary queries stay indexable.
func buildSearchFilter(query string, fields []string) (string, []any) {
	if query == "" {
		return "", nil
	}

	selected := fields
	if len(selected) == 0 {
		selected = searchableColumnOrder
	}

	needsEscape := strings.ContainsAny(query, `%_`)
	pattern := "%" + query + "%"
	if needsEscape {
		escaped := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(query)
		pattern = "%" + escaped + "%"
	}

	conditions := make([]string, 0, len(selected))
	args := make([]any, 0, len(selected))
	for _, field := range selected {
		column, ok := searchableColumns[field]
		if !ok {
			continue
		}
		if needsEscape {
			conditions = append(conditions, fmt.Sprintf("f.%s LIKE ? ESCAPE '\\'", column))
		} else {
			conditions = append(conditions, fmt.Sprintf("f.%s LIKE ?", column))
		}
		args = append(args, pattern)
	}

	if len(conditions) == 0 {
		return "", nil
	}

	return "(" + strings.Join(conditions, " OR ") + ")", args
}

// SearchApplications retrieves applications with indexed SQL search and pagination
func (s *SQLiteStore) SearchApplications(query string, fields []string, page, pageSize int) ([]*models.MinecraftApplication, int, error) {
	return s.SearchApplicationsWithFilters(query, fields, page, pageSize, ApplicationFilters{})
}

type ApplicationFilters struct {
	SubmittedFrom  string `json:"submittedFrom"`
	SubmittedTo    string `json:"submittedTo"`
	Status         string `json:"status"`
	LastModifiedBy string `json:"lastModifiedBy"`
}

// SearchApplicationsWithFilters applies search and list filters before counting and paging.
func (s *SQLiteStore) SearchApplicationsWithFilters(query string, fields []string, page, pageSize int, filters ApplicationFilters) ([]*models.MinecraftApplication, int, error) {
	return s.searchApplications(query, fields, page, pageSize, filters, 0)
}

// SearchApplicationsBefore continues a filtered list below the last application ID seen.
func (s *SQLiteStore) SearchApplicationsBefore(query string, fields []string, pageSize int, filters ApplicationFilters, beforeID int) ([]*models.MinecraftApplication, int, error) {
	return s.searchApplications(query, fields, 1, pageSize, filters, beforeID)
}

func (s *SQLiteStore) searchApplications(query string, fields []string, page, pageSize int, filters ApplicationFilters, beforeID int) ([]*models.MinecraftApplication, int, error) {
	// Validate and set defaults
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 50
	}

	search, args := buildSearchFilter(query, fields)
	from := ` FROM applications a`
	var conditions []string
	if search != "" {
		from += ` JOIN applications_fts f ON f.rowid = a.id`
		conditions = append(conditions, search)
	}
	if filters.SubmittedFrom != "" {
		conditions = append(conditions, `DATE(a.submission_date) >= ?`)
		args = append(args, filters.SubmittedFrom)
	}
	if filters.SubmittedTo != "" {
		conditions = append(conditions, `DATE(a.submission_date) <= ?`)
		args = append(args, filters.SubmittedTo)
	}
	switch filters.Status {
	case "unreviewed":
		conditions = append(conditions, `a.is_reviewed = FALSE`)
	case "pending", "accepted", "rejected":
		conditions = append(conditions, `a.is_reviewed = TRUE AND a.acceptance_status = ?`)
		args = append(args, filters.Status)
	}
	if filters.LastModifiedBy != "" {
		conditions = append(conditions, lastApplicationModifier+` = ?`)
		args = append(args, filters.LastModifiedBy)
	}
	if len(conditions) > 0 {
		from += " WHERE " + strings.Join(conditions, " AND ")
	}

	var total int
	if err := s.db.QueryRow(`SELECT COUNT(*)`+from, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("error counting applications: %w", err)
	}

	if total == 0 || page-1 > (total-1)/pageSize {
		return []*models.MinecraftApplication{}, total, nil
	}
	offset := (page - 1) * pageSize

	// Keep the total for the whole filtered list; the cursor only limits the rows returned.
	if beforeID > 0 {
		if len(conditions) == 0 {
			from += " WHERE a.id < ?"
		} else {
			from += " AND a.id < ?"
		}
		args = append(args, beforeID)
	}
	dataQuery := `SELECT ` + applicationSelectColumns + from + ` ORDER BY a.id DESC LIMIT ? OFFSET ?`
	dataArgs := append(append([]any{}, args...), pageSize, offset)

	rows, err := s.db.Query(dataQuery, dataArgs...)
	if err != nil {
		return nil, 0, fmt.Errorf("error querying applications: %w", err)
	}
	defer rows.Close()

	applications := make([]*models.MinecraftApplication, 0, pageSize)
	for rows.Next() {
		app := &models.MinecraftApplication{}
		if err := rows.Scan(
			&app.ID,
			&app.DiscordUsername,
			&app.MinecraftUsername,
			&app.Age,
			&app.FavoriteAboutMinecraft,
			&app.UnderstandingOfSMP,
			&app.JoinedDiscord,
			&app.SubmissionDate,
			&app.IsReviewed,
			&app.ReviewedAt,
			&app.ReviewNotes,
			&app.AcceptanceStatus,
		); err != nil {
			return nil, 0, fmt.Errorf("error scanning application: %w", err)
		}
		applications = append(applications, app)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("error iterating applications: %w", err)
	}

	return applications, total, nil
}

// UpdateApplication updates an existing application
func (s *SQLiteStore) UpdateApplication(app *models.MinecraftApplication) error {
	query := `
	UPDATE applications SET
		discord_username = ?,
		minecraft_username = ?,
		age = ?,
		favorite_about_minecraft = ?,
		understanding_of_smp = ?,
		joined_discord = ?,
		submission_date = ?,
		is_reviewed = ?,
		reviewed_at = ?,
		review_notes = ?,
		acceptance_status = ?
	WHERE id = ?`

	_, err := s.db.Exec(query,
		app.DiscordUsername,
		app.MinecraftUsername,
		app.Age,
		app.FavoriteAboutMinecraft,
		app.UnderstandingOfSMP,
		app.JoinedDiscord,
		app.SubmissionDate,
		app.IsReviewed,
		app.ReviewedAt,
		app.ReviewNotes,
		app.AcceptanceStatus,
		app.ID,
	)
	if err != nil {
		return fmt.Errorf("error updating application: %w", err)
	}

	return nil
}

// DeleteApplication removes an application by ID
func (s *SQLiteStore) DeleteApplication(id int) error {
	query := `DELETE FROM applications WHERE id = ?`
	_, err := s.db.Exec(query, id)
	if err != nil {
		return fmt.Errorf("error deleting application: %w", err)
	}
	return nil
}

// GetApplicationStatistics retrieves aggregate statistics for admin reporting.
func (s *SQLiteStore) GetApplicationStatistics() (*models.ApplicationStatistics, error) {
	stats := &models.ApplicationStatistics{}

	aggregateQuery := `
	SELECT
		COUNT(*) AS total_applications,
		COALESCE(SUM(CASE WHEN is_reviewed = 1 THEN 1 ELSE 0 END), 0) AS reviewed_applications,
		COALESCE(SUM(CASE WHEN is_reviewed = 0 THEN 1 ELSE 0 END), 0) AS unreviewed_applications,
		COALESCE(SUM(CASE WHEN acceptance_status = 'accepted' THEN 1 ELSE 0 END), 0) AS accepted_applications,
		COALESCE(SUM(CASE WHEN acceptance_status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_applications,
		COALESCE(SUM(CASE WHEN acceptance_status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected_applications,
		COALESCE(SUM(CASE WHEN joined_discord = 1 THEN 1 ELSE 0 END), 0) AS joined_discord_count,
		COALESCE(AVG(age), 0) AS average_age
	FROM applications`

	if err := s.db.QueryRow(aggregateQuery).Scan(
		&stats.TotalApplications,
		&stats.ReviewedApplications,
		&stats.UnreviewedApplications,
		&stats.AcceptedApplications,
		&stats.PendingApplications,
		&stats.RejectedApplications,
		&stats.JoinedDiscordCount,
		&stats.AverageAge,
	); err != nil {
		return nil, fmt.Errorf("error getting aggregate statistics: %w", err)
	}

	type dailyRow struct {
		Date  string
		Count int
	}

	recentRows := make(map[string]int)
	recentQuery := `
	SELECT DATE(submission_date) AS submission_day, COUNT(*) AS total
	FROM applications
	WHERE submission_date >= datetime('now', '-6 days')
	GROUP BY submission_day
	ORDER BY submission_day ASC`

	rows, err := s.db.Query(recentQuery)
	if err != nil {
		return nil, fmt.Errorf("error getting recent submissions: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var row dailyRow
		if err := rows.Scan(&row.Date, &row.Count); err != nil {
			return nil, fmt.Errorf("error scanning recent submission row: %w", err)
		}
		recentRows[row.Date] = row.Count
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating recent submission rows: %w", err)
	}

	stats.RecentSubmissions = make([]models.DailySubmissionCount, 0, 7)
	now := time.Now().UTC()
	for dayOffset := 6; dayOffset >= 0; dayOffset-- {
		currentDay := now.AddDate(0, 0, -dayOffset).Format("2006-01-02")
		stats.RecentSubmissions = append(stats.RecentSubmissions, models.DailySubmissionCount{
			Date:  currentDay,
			Count: recentRows[currentDay],
		})
	}

	return stats, nil
}

// Close closes the database connection
func (s *SQLiteStore) Close() error {
	return s.db.Close()
}
