package database

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"
	"tyforms/internal/models"
)

var ErrQuestionNotFound = errors.New("question not found")

func isValidQuestionType(t string) bool {
	switch t {
	case models.QuestionTypeText, models.QuestionTypeTextarea, models.QuestionTypeNumber, models.QuestionTypeBoolean,
		models.QuestionTypeTimezone, models.QuestionTypeHours:
		return true
	}
	return false
}

func isBuiltinQuestionKey(key string) bool {
	switch key {
	case models.QuestionDiscordUsername, models.QuestionMinecraftUsername, models.QuestionAge,
		models.QuestionFavoriteAboutMinecraft, models.QuestionUnderstandingOfSMP, models.QuestionJoinedDiscord:
		return true
	}
	return false
}

func scanQuestions(rows *sql.Rows) ([]*models.ApplicationQuestion, error) {
	defer rows.Close()
	questions := make([]*models.ApplicationQuestion, 0)
	for rows.Next() {
		q := &models.ApplicationQuestion{}
		if err := rows.Scan(&q.ID, &q.Key, &q.Label, &q.Type, &q.Required, &q.Position, &q.Enabled, &q.Builtin, &q.ShowInPreview); err != nil {
			return nil, fmt.Errorf("error scanning question: %w", err)
		}
		questions = append(questions, q)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating questions: %w", err)
	}
	return questions, nil
}

// ListQuestions returns all application questions in display order.
func (s *SQLiteStore) ListQuestions() ([]*models.ApplicationQuestion, error) {
	rows, err := s.db.Query(`
		SELECT id, key, label, type, required, position, enabled, builtin, show_in_preview
		FROM application_questions ORDER BY position ASC, id ASC`)
	if err != nil {
		return nil, fmt.Errorf("error listing questions: %w", err)
	}
	return scanQuestions(rows)
}

// ListEnabledQuestions returns only the enabled questions in display order.
func (s *SQLiteStore) ListEnabledQuestions() ([]*models.ApplicationQuestion, error) {
	rows, err := s.db.Query(`
		SELECT id, key, label, type, required, position, enabled, builtin, show_in_preview
		FROM application_questions WHERE enabled = TRUE ORDER BY position ASC, id ASC`)
	if err != nil {
		return nil, fmt.Errorf("error listing enabled questions: %w", err)
	}
	return scanQuestions(rows)
}

// GetQuestion retrieves one application question by ID.
func (s *SQLiteStore) GetQuestion(id int) (*models.ApplicationQuestion, error) {
	q := &models.ApplicationQuestion{}
	err := s.db.QueryRow(`
		SELECT id, key, label, type, required, position, enabled, builtin, show_in_preview
		FROM application_questions WHERE id = ?`, id).Scan(
		&q.ID, &q.Key, &q.Label, &q.Type, &q.Required, &q.Position, &q.Enabled, &q.Builtin, &q.ShowInPreview,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrQuestionNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("error getting question: %w", err)
	}
	return q, nil
}

// CreateQuestion adds a new custom application question at the end of the list.
func (s *SQLiteStore) CreateQuestion(label, qType string, required, enabled, showInPreview bool) (*models.ApplicationQuestion, error) {
	label = strings.TrimSpace(label)
	if label == "" {
		return nil, errors.New("question label is required")
	}
	if !isValidQuestionType(qType) {
		return nil, errors.New("invalid question type")
	}

	var maxPos sql.NullInt64
	if err := s.db.QueryRow(`SELECT MAX(position) FROM application_questions`).Scan(&maxPos); err != nil {
		return nil, fmt.Errorf("error getting question position: %w", err)
	}
	position := 0
	if maxPos.Valid {
		position = int(maxPos.Int64) + 1
	}

	buf := make([]byte, 6)
	if _, err := rand.Read(buf); err != nil {
		return nil, fmt.Errorf("error generating question key: %w", err)
	}
	key := "q_" + hex.EncodeToString(buf)

	now := time.Now().UTC()
	res, err := s.db.Exec(`
		INSERT INTO application_questions (key, label, type, required, position, enabled, builtin, show_in_preview, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, FALSE, ?, ?, ?)`,
		key, label, qType, required, position, enabled, showInPreview, now, now,
	)
	if err != nil {
		return nil, fmt.Errorf("error creating question: %w", err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return nil, fmt.Errorf("error getting question id: %w", err)
	}
	return &models.ApplicationQuestion{
		ID:            int(id),
		Key:           key,
		Label:         label,
		Type:          qType,
		Required:      required,
		Position:      position,
		Enabled:       enabled,
		Builtin:       false,
		ShowInPreview: showInPreview,
	}, nil
}

// UpdateQuestion updates a question's label, type, required/enabled flags and
// position. The hardcoded username questions cannot be modified.
func (s *SQLiteStore) UpdateQuestion(q *models.ApplicationQuestion) (*models.ApplicationQuestion, error) {
	existing, err := s.GetQuestion(q.ID)
	if err != nil {
		return nil, err
	}
	if models.IsHardcodedQuestionKey(existing.Key) {
		return nil, errors.New("this question is hardcoded and cannot be modified")
	}

	label := strings.TrimSpace(q.Label)
	if label == "" {
		return nil, errors.New("question label is required")
	}

	qType := q.Type
	if !isValidQuestionType(qType) {
		return nil, errors.New("invalid question type")
	}

	enabled := q.Enabled
	required := q.Required

	_, err = s.db.Exec(`
		UPDATE application_questions
		SET label = ?, type = ?, required = ?, enabled = ?, show_in_preview = ?, position = ?, updated_at = ?
		WHERE id = ?`,
		label, qType, required, enabled, q.ShowInPreview, q.Position, time.Now().UTC(), q.ID,
	)
	if err != nil {
		return nil, fmt.Errorf("error updating question: %w", err)
	}
	return s.GetQuestion(q.ID)
}

// MoveQuestion swaps a question with its neighbour in display order.
// delta is -1 to move up or +1 to move down.
func (s *SQLiteStore) MoveQuestion(id, delta int) error {
	if delta == 0 {
		return nil
	}
	questions, err := s.ListQuestions()
	if err != nil {
		return err
	}
	index := -1
	for i, q := range questions {
		if q.ID == id {
			index = i
			break
		}
	}
	if index == -1 {
		return ErrQuestionNotFound
	}
	target := index + delta
	if target < 0 || target >= len(questions) {
		return nil
	}

	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("error starting question move: %w", err)
	}
	defer tx.Rollback()

	now := time.Now().UTC()
	// Normalize positions for all rows, then swap the two moved ones.
	for i, q := range questions {
		pos := i
		if i == index {
			pos = target
		} else if i == target {
			pos = index
		}
		if _, err := tx.Exec(`UPDATE application_questions SET position = ?, updated_at = ? WHERE id = ?`, pos, now, q.ID); err != nil {
			return fmt.Errorf("error moving question: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("error committing question move: %w", err)
	}
	return nil
}

// DeleteQuestion removes a question and its stored answers. The hardcoded
// username questions cannot be deleted.
func (s *SQLiteStore) DeleteQuestion(id int) error {
	q, err := s.GetQuestion(id)
	if err != nil {
		return err
	}
	if models.IsHardcodedQuestionKey(q.Key) {
		return errors.New("this question is hardcoded and cannot be deleted")
	}

	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("error starting question delete: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM application_answers WHERE question_key = ?`, q.Key); err != nil {
		return fmt.Errorf("error deleting question answers: %w", err)
	}
	if _, err := tx.Exec(`DELETE FROM application_questions WHERE id = ?`, id); err != nil {
		return fmt.Errorf("error deleting question: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("error committing question delete: %w", err)
	}
	return nil
}

// attachAnswers loads custom question answers for the given applications and
// attaches them to each application's Answers map.
func (s *SQLiteStore) attachAnswers(applications []*models.MinecraftApplication) error {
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
		`SELECT application_id, question_key, value FROM application_answers WHERE application_id IN (`+strings.Join(placeholders, ",")+`)`,
		ids...,
	)
	if err != nil {
		return fmt.Errorf("error loading application answers: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var appID int
		var key, value string
		if err := rows.Scan(&appID, &key, &value); err != nil {
			return fmt.Errorf("error scanning application answer: %w", err)
		}
		app := byID[appID]
		if app == nil {
			continue
		}
		if app.Answers == nil {
			app.Answers = make(map[string]string)
		}
		app.Answers[key] = value
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("error iterating application answers: %w", err)
	}
	return nil
}

// GetQuestionLabels returns a map of question key to label for all questions.
func (s *SQLiteStore) GetQuestionLabels() (map[string]string, error) {
	questions, err := s.ListQuestions()
	if err != nil {
		return nil, err
	}
	labels := make(map[string]string, len(questions))
	for _, q := range questions {
		labels[q.Key] = q.Label
	}
	return labels, nil
}
