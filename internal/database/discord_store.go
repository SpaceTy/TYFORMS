package database

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"tyforms/internal/models"
)

// GetDiscordApplicationSession returns the in-progress DM application for a
// Discord user, or nil when none exists.
func (s *SQLiteStore) GetDiscordApplicationSession(userID string) (*models.DiscordApplicationSession, error) {
	row := s.db.QueryRow(`
		SELECT discord_user_id, discord_username, step, minecraft_username, age,
		       favorite_about_minecraft, understanding_of_smp, joined_discord, awaiting_mc_confirm, answers, updated_at
		FROM discord_application_sessions WHERE discord_user_id = ?`, userID)

	session := &models.DiscordApplicationSession{}
	var answersJSON string
	err := row.Scan(
		&session.DiscordUserID,
		&session.DiscordUsername,
		&session.Step,
		&session.MinecraftUsername,
		&session.Age,
		&session.FavoriteAboutMinecraft,
		&session.UnderstandingOfSMP,
		&session.JoinedDiscord,
		&session.AwaitingMCConfirm,
		&answersJSON,
		&session.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("error getting discord application session: %w", err)
	}
	if answersJSON != "" {
		if err := json.Unmarshal([]byte(answersJSON), &session.Answers); err != nil {
			session.Answers = nil
		}
	}
	return session, nil
}

// SaveDiscordApplicationSession inserts or updates an in-progress DM application.
func (s *SQLiteStore) SaveDiscordApplicationSession(session *models.DiscordApplicationSession) error {
	answersJSON := "{}"
	if len(session.Answers) > 0 {
		data, err := json.Marshal(session.Answers)
		if err != nil {
			return fmt.Errorf("error encoding discord session answers: %w", err)
		}
		answersJSON = string(data)
	}
	session.UpdatedAt = time.Now().UTC()
	_, err := s.db.Exec(`
		INSERT INTO discord_application_sessions (
			discord_user_id, discord_username, step, minecraft_username, age,
			favorite_about_minecraft, understanding_of_smp, joined_discord, awaiting_mc_confirm, answers, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(discord_user_id) DO UPDATE SET
			discord_username = excluded.discord_username,
			step = excluded.step,
			minecraft_username = excluded.minecraft_username,
			age = excluded.age,
			favorite_about_minecraft = excluded.favorite_about_minecraft,
			understanding_of_smp = excluded.understanding_of_smp,
			joined_discord = excluded.joined_discord,
			awaiting_mc_confirm = excluded.awaiting_mc_confirm,
			answers = excluded.answers,
			updated_at = excluded.updated_at`,
		session.DiscordUserID,
		session.DiscordUsername,
		session.Step,
		session.MinecraftUsername,
		session.Age,
		session.FavoriteAboutMinecraft,
		session.UnderstandingOfSMP,
		session.JoinedDiscord,
		session.AwaitingMCConfirm,
		answersJSON,
		session.UpdatedAt,
	)
	if err != nil {
		return fmt.Errorf("error saving discord application session: %w", err)
	}
	return nil
}

// DeleteDiscordApplicationSession removes an in-progress DM application.
func (s *SQLiteStore) DeleteDiscordApplicationSession(userID string) error {
	if _, err := s.db.Exec(`DELETE FROM discord_application_sessions WHERE discord_user_id = ?`, userID); err != nil {
		return fmt.Errorf("error deleting discord application session: %w", err)
	}
	return nil
}

// GetDiscordApplicationID returns the application ID submitted by a Discord
// user, if any.
func (s *SQLiteStore) GetDiscordApplicationID(userID string) (int, bool, error) {
	var appID int
	err := s.db.QueryRow(`SELECT application_id FROM discord_applications WHERE discord_user_id = ? ORDER BY id DESC LIMIT 1`, userID).Scan(&appID)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, false, nil
	}
	if err != nil {
		return 0, false, fmt.Errorf("error getting discord application link: %w", err)
	}
	return appID, true, nil
}

// LinkDiscordApplication records that a Discord user submitted an application.
func (s *SQLiteStore) LinkDiscordApplication(userID string, applicationID int) error {
	_, err := s.db.Exec(`
		INSERT INTO discord_applications (discord_user_id, application_id, created_at)
		VALUES (?, ?, ?)`,
		userID, applicationID, time.Now().UTC(),
	)
	if err != nil {
		return fmt.Errorf("error linking discord application: %w", err)
	}
	return nil
}

// attachDiscordSources marks applications that were submitted through the
// Discord bot.
func (s *SQLiteStore) attachDiscordSources(applications []*models.MinecraftApplication) error {
	if len(applications) == 0 {
		return nil
	}
	ids := make([]any, 0, len(applications))
	placeholders := make([]string, 0, len(applications))
	byID := make(map[int]*models.MinecraftApplication, len(applications))
	for _, app := range applications {
		ids = append(ids, app.ID)
		placeholders = append(placeholders, "?")
		byID[app.ID] = app
	}
	rows, err := s.db.Query(
		`SELECT DISTINCT application_id FROM discord_applications WHERE application_id IN (`+strings.Join(placeholders, ",")+`)`,
		ids...,
	)
	if err != nil {
		return fmt.Errorf("error loading discord application sources: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var id int
		if err := rows.Scan(&id); err != nil {
			return fmt.Errorf("error scanning discord application source: %w", err)
		}
		if app := byID[id]; app != nil {
			app.FromDiscord = true
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("error iterating discord application sources: %w", err)
	}
	return nil
}

// GetDiscordRecipientIDs returns Discord user IDs that submitted any of the
// given applications (used to notify applicants of status changes).
func (s *SQLiteStore) GetDiscordRecipientIDs(applicationIDs []int) ([]string, error) {
	if len(applicationIDs) == 0 {
		return nil, nil
	}
	placeholders := make([]string, 0, len(applicationIDs))
	args := make([]any, 0, len(applicationIDs))
	for _, id := range applicationIDs {
		placeholders = append(placeholders, "?")
		args = append(args, id)
	}
	rows, err := s.db.Query(
		`SELECT DISTINCT discord_user_id FROM discord_applications WHERE application_id IN (`+strings.Join(placeholders, ",")+`)`,
		args...,
	)
	if err != nil {
		return nil, fmt.Errorf("error getting discord recipients: %w", err)
	}
	defer rows.Close()

	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("error scanning discord recipient: %w", err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating discord recipients: %w", err)
	}
	return ids, nil
}
