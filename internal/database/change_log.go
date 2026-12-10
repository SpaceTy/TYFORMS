package database

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
	"tyforms/internal/models"
)

// Choose the latest admin entry before comparing usernames. Non-admin
// submissions and imported applications without history have no modifier.
const lastApplicationModifier = `(SELECT c.admin_username FROM change_log c
	WHERE c.application_id = a.id AND c.admin_id IS NOT NULL
	ORDER BY c.id DESC LIMIT 1)`

// ListApplicationModifiers returns filter options from the current applications,
// including historical usernames whose admin accounts have since been deleted.
func (s *SQLiteStore) ListApplicationModifiers() ([]string, error) {
	rows, err := s.db.Query(`SELECT DISTINCT ` + lastApplicationModifier + ` AS modifier
		FROM applications a WHERE modifier IS NOT NULL AND modifier <> ''
		ORDER BY modifier COLLATE NOCASE, modifier`)
	if err != nil {
		return nil, fmt.Errorf("error querying application modifiers: %w", err)
	}
	defer rows.Close()

	modifiers := []string{}
	for rows.Next() {
		var username string
		if err := rows.Scan(&username); err != nil {
			return nil, fmt.Errorf("error scanning application modifier: %w", err)
		}
		modifiers = append(modifiers, username)
	}
	return modifiers, rows.Err()
}

// RecordChange appends a new node to an application's change tree. The parent
// is the change that was current when this change was made, so concurrent
// edits from the same base state become sibling branches. The first change for
// an application becomes the tree root.
func (s *SQLiteStore) RecordChange(applicationID int, adminID *int, adminUsername, action string, changes []models.FieldChange) error {
	if changes == nil {
		changes = []models.FieldChange{}
	}
	changesJSON, err := json.Marshal(changes)
	if err != nil {
		return fmt.Errorf("error marshaling changes: %w", err)
	}

	var parentID, rootID *int
	var parentRoot int
	err = s.db.QueryRow(
		`SELECT id, COALESCE(root_id, id) FROM change_log WHERE application_id = ? ORDER BY id DESC LIMIT 1`,
		applicationID,
	).Scan(&parentID, &parentRoot)
	switch {
	case err == nil:
		rootID = &parentRoot
	case errors.Is(err, sql.ErrNoRows):
		// First change for this application; it becomes the root.
	default:
		return fmt.Errorf("error finding parent change: %w", err)
	}

	result, err := s.db.Exec(
		`INSERT INTO change_log (application_id, parent_id, root_id, admin_id, admin_username, action, changes, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		applicationID, parentID, rootID, adminID, adminUsername, action, string(changesJSON), time.Now().UTC(),
	)
	if err != nil {
		return fmt.Errorf("error recording change: %w", err)
	}

	// Self-root the first change of the tree.
	if rootID == nil {
		id, err := result.LastInsertId()
		if err != nil {
			return fmt.Errorf("error getting change id: %w", err)
		}
		if _, err := s.db.Exec(`UPDATE change_log SET root_id = id WHERE id = ? AND root_id IS NULL`, id); err != nil {
			return fmt.Errorf("error linking change root: %w", err)
		}
	}

	return nil
}

// GetApplicationChanges returns the full change tree (in insertion order) for one application
func (s *SQLiteStore) GetApplicationChanges(applicationID int) ([]*models.ChangeEntry, error) {
	return s.queryChanges(`SELECT id, application_id, parent_id, root_id, admin_id, admin_username, action, changes, created_at FROM change_log WHERE application_id = ? ORDER BY id ASC`, applicationID)
}

type HistoryFilters struct {
	Action        string `json:"action"`
	AdminUsername string `json:"adminUsername"`
	SystemOnly    bool   `json:"systemOnly"`
	From          string `json:"from"`
	Through       string `json:"through"`
}

// ListHistoryAdmins includes the recorded usernames of admins who have since been deleted.
func (s *SQLiteStore) ListHistoryAdmins() ([]string, error) {
	rows, err := s.db.Query(`SELECT DISTINCT admin_username FROM change_log
		WHERE admin_id IS NOT NULL AND admin_username <> ''
		ORDER BY admin_username COLLATE NOCASE, admin_username`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	admins := []string{}
	for rows.Next() {
		var username string
		if err := rows.Scan(&username); err != nil {
			return nil, err
		}
		admins = append(admins, username)
	}
	return admins, rows.Err()
}

// SearchChanges returns matching changes newest first and a zero cursor when
// there are no older matches.
func (s *SQLiteStore) SearchChanges(search string, filters HistoryFilters, limit, beforeID int) ([]*models.ChangeEntry, int, error) {
	if limit < 1 || limit > 500 {
		limit = 100
	}
	query := `SELECT c.id, c.application_id, c.parent_id, c.root_id, c.admin_id, c.admin_username, c.action, c.changes, c.created_at FROM change_log c`
	var conditions []string
	var args []any
	if beforeID > 0 {
		conditions = append(conditions, `c.id < ?`)
		args = append(args, beforeID)
	}
	if filters.Action != "" {
		conditions = append(conditions, `c.action = ?`)
		args = append(args, filters.Action)
	}
	if filters.SystemOnly {
		conditions = append(conditions, `c.admin_id IS NULL`)
	} else if filters.AdminUsername != "" {
		conditions = append(conditions, `c.admin_id IS NOT NULL AND c.admin_username = ?`)
		args = append(args, filters.AdminUsername)
	}
	if filters.From != "" {
		conditions = append(conditions, `DATE(c.created_at) >= ?`)
		args = append(args, filters.From)
	}
	if filters.Through != "" {
		conditions = append(conditions, `DATE(c.created_at) <= ?`)
		args = append(args, filters.Through)
	}
	search = strings.TrimSpace(search)
	if id, err := strconv.Atoi(strings.TrimPrefix(search, "#")); strings.HasPrefix(search, "#") && err == nil && id > 0 {
		conditions = append(conditions, `c.application_id = ?`)
		args = append(args, id)
	} else if search != "" {
		conditions = append(conditions, `(
			CAST(c.application_id AS TEXT) = :term
			OR instr(lower(c.admin_username), lower(:term)) > 0
			OR EXISTS (
				SELECT 1 FROM applications a WHERE a.id = c.application_id
				AND (instr(lower(a.minecraft_username), lower(:term)) > 0
				     OR instr(lower(a.discord_username), lower(:term)) > 0)
			)
			OR EXISTS (
				SELECT 1 FROM json_each(c.changes) f
				WHERE instr(lower(f.value ->> 'field'), lower(:term)) > 0
				   OR instr(lower(f.value ->> 'old'), lower(:term)) > 0
				   OR instr(lower(f.value ->> 'new'), lower(:term)) > 0
			)
		)`)
		args = append(args, sql.Named("term", search))
	}
	if len(conditions) > 0 {
		query += ` WHERE ` + strings.Join(conditions, ` AND `)
	}
	entries, err := s.queryChanges(query+` ORDER BY c.id DESC LIMIT ?`, append(args, limit+1)...)
	if err != nil {
		return nil, 0, err
	}
	if len(entries) > limit {
		return entries[:limit], entries[limit-1].ID, nil
	}
	return entries, 0, nil
}

func (s *SQLiteStore) queryChanges(query string, args ...any) ([]*models.ChangeEntry, error) {
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("error querying changes: %w", err)
	}
	defer rows.Close()

	var entries []*models.ChangeEntry
	for rows.Next() {
		entry := &models.ChangeEntry{}
		var changesJSON string
		err := rows.Scan(
			&entry.ID,
			&entry.ApplicationID,
			&entry.ParentID,
			&entry.RootID,
			&entry.AdminID,
			&entry.AdminUsername,
			&entry.Action,
			&changesJSON,
			&entry.CreatedAt,
		)
		if err != nil {
			return nil, fmt.Errorf("error scanning change: %w", err)
		}
		if err := json.Unmarshal([]byte(changesJSON), &entry.Changes); err != nil {
			return nil, fmt.Errorf("error unmarshaling changes: %w", err)
		}
		if entry.Changes == nil {
			entry.Changes = []models.FieldChange{}
		}
		entries = append(entries, entry)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating changes: %w", err)
	}

	if entries == nil {
		entries = []*models.ChangeEntry{}
	}
	return entries, nil
}
