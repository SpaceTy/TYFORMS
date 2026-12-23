package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"tyforms/internal/models"
)

type questionAuthRequest struct {
	Password string `json:"password"`
	Token    string `json:"token"`
}

// GetPublicQuestions returns the enabled application questions for the public form.
func (h *ApplicationHandler) GetPublicQuestions(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	questions, err := h.store.ListEnabledQuestions()
	if err != nil {
		http.Error(w, "Error retrieving questions", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":   true,
		"questions": questions,
	})
}

// ListQuestions returns all application questions (admin only).
func (h *ApplicationHandler) ListQuestions(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var auth questionAuthRequest
	if err := json.NewDecoder(r.Body).Decode(&auth); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	if !h.checkAuth(auth.Password, auth.Token) {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	questions, err := h.store.ListQuestions()
	if err != nil {
		http.Error(w, "Error retrieving questions", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":   true,
		"questions": questions,
	})
}

// CreateQuestion adds a new custom application question (admin only).
func (h *ApplicationHandler) CreateQuestion(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req struct {
		Password      string   `json:"password"`
		Token         string   `json:"token"`
		Label         string   `json:"label"`
		Type          string   `json:"type"`
		Subtype       string   `json:"subtype"`
		RangeMin      *float64 `json:"rangeMin"`
		RangeMax      *float64 `json:"rangeMax"`
		RangeStep     *float64 `json:"rangeStep"`
		Required      bool     `json:"required"`
		Enabled       *bool    `json:"enabled"`
		ShowInPreview *bool    `json:"showInPreview"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	if !h.checkAuth(req.Password, req.Token) {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}
	showInPreview := true
	if req.ShowInPreview != nil {
		showInPreview = *req.ShowInPreview
	}
	if req.Type == "" {
		req.Type = models.QuestionTypeText
	}

	q, err := h.store.CreateQuestion(req.Label, req.Type, req.Subtype, req.RangeMin, req.RangeMax, req.RangeStep, req.Required, enabled, showInPreview)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":  true,
		"question": q,
	})
}

// UpdateQuestion updates label, type, required/enabled flags for a question (admin only).
func (h *ApplicationHandler) UpdateQuestion(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req struct {
		Password      string   `json:"password"`
		Token         string   `json:"token"`
		ID            int      `json:"id"`
		Label         *string  `json:"label"`
		Type          *string  `json:"type"`
		Subtype       *string  `json:"subtype"`
		RangeMin      *float64 `json:"rangeMin"`
		RangeMax      *float64 `json:"rangeMax"`
		RangeStep     *float64 `json:"rangeStep"`
		Required      *bool    `json:"required"`
		Enabled       *bool    `json:"enabled"`
		ShowInPreview *bool    `json:"showInPreview"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	if !h.checkAuth(req.Password, req.Token) {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	existing, err := h.store.GetQuestion(req.ID)
	if err != nil {
		http.Error(w, "Question not found", http.StatusNotFound)
		return
	}
	if req.Label != nil {
		existing.Label = *req.Label
	}
	if req.Type != nil {
		existing.Type = *req.Type
	}
	if req.Subtype != nil {
		existing.Subtype = *req.Subtype
	}
	if req.RangeMin != nil {
		existing.RangeMin = req.RangeMin
	}
	if req.RangeMax != nil {
		existing.RangeMax = req.RangeMax
	}
	if req.RangeStep != nil {
		existing.RangeStep = req.RangeStep
	}
	if req.Required != nil {
		existing.Required = *req.Required
	}
	if req.Enabled != nil {
		existing.Enabled = *req.Enabled
	}
	if req.ShowInPreview != nil {
		existing.ShowInPreview = *req.ShowInPreview
	}

	q, err := h.store.UpdateQuestion(existing)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":  true,
		"question": q,
	})
}

// MoveQuestion moves a question up or down in display order (admin only).
func (h *ApplicationHandler) MoveQuestion(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req struct {
		Password  string `json:"password"`
		Token     string `json:"token"`
		ID        int    `json:"id"`
		Direction int    `json:"direction"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	if !h.checkAuth(req.Password, req.Token) {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	if req.Direction != -1 && req.Direction != 1 {
		http.Error(w, "Invalid direction", http.StatusBadRequest)
		return
	}
	if err := h.store.MoveQuestion(req.ID, req.Direction); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]bool{"success": true})
}

// DeleteQuestion removes a custom question (admin only).
func (h *ApplicationHandler) DeleteQuestion(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req struct {
		Password string `json:"password"`
		Token    string `json:"token"`
		ID       int    `json:"id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	if !h.checkAuth(req.Password, req.Token) {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	if err := h.store.DeleteQuestion(req.ID); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]bool{"success": true})
}

// normalizeBooleanAnswer accepts common truthy/falsy spellings.
func normalizeBooleanAnswer(value string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "true", "yes", "y", "1":
		return "true", true
	case "false", "no", "n", "0":
		return "false", true
	}
	return "", false
}

// validateSubmittedApplication enforces the enabled question set and keeps only
// answers to currently enabled questions. All questions are answered through the
// Answers map; legacy columns are kept in sync for search and reporting.
func validateSubmittedApplication(app *models.MinecraftApplication, questions []*models.ApplicationQuestion) error {
	if app.Answers == nil {
		app.Answers = make(map[string]string)
	}
	// Accept legacy payloads that still send fixed columns instead of Answers.
	if _, ok := app.Answers[models.QuestionDiscordUsername]; !ok && strings.TrimSpace(app.DiscordUsername) != "" {
		app.Answers[models.QuestionDiscordUsername] = app.DiscordUsername
	}
	if _, ok := app.Answers[models.QuestionMinecraftUsername]; !ok && strings.TrimSpace(app.MinecraftUsername) != "" {
		app.Answers[models.QuestionMinecraftUsername] = app.MinecraftUsername
	}
	if _, ok := app.Answers[models.QuestionAge]; !ok && app.Age > 0 {
		app.Answers[models.QuestionAge] = strconv.Itoa(app.Age)
	}
	if _, ok := app.Answers[models.QuestionFavoriteAboutMinecraft]; !ok && strings.TrimSpace(app.FavoriteAboutMinecraft) != "" {
		app.Answers[models.QuestionFavoriteAboutMinecraft] = app.FavoriteAboutMinecraft
	}
	if _, ok := app.Answers[models.QuestionUnderstandingOfSMP]; !ok && strings.TrimSpace(app.UnderstandingOfSMP) != "" {
		app.Answers[models.QuestionUnderstandingOfSMP] = app.UnderstandingOfSMP
	}
	if _, ok := app.Answers[models.QuestionJoinedDiscord]; !ok && app.JoinedDiscord {
		app.Answers[models.QuestionJoinedDiscord] = "true"
	}

	filtered := make(map[string]string)
	for _, q := range questions {
		value := strings.TrimSpace(app.Answers[q.Key])
		switch q.Type {
		case models.QuestionTypeBoolean:
			if value != "" {
				normalized, ok := normalizeBooleanAnswer(value)
				if !ok {
					return fmt.Errorf("%s must be yes or no", strings.TrimSpace(q.Label))
				}
				value = normalized
			}
		case models.QuestionTypeNumber:
			if value != "" {
				parsed, err := strconv.ParseFloat(value, 64)
				if err != nil {
					return fmt.Errorf("%s must be a number", strings.TrimSpace(q.Label))
				}
				if q.Subtype == models.QuestionSubtypeSlider && q.RangeMin != nil && q.RangeMax != nil {
					if parsed < *q.RangeMin || parsed > *q.RangeMax {
						return fmt.Errorf("%s must be between %s and %s", strings.TrimSpace(q.Label), strconv.FormatFloat(*q.RangeMin, 'f', -1, 64), strconv.FormatFloat(*q.RangeMax, 'f', -1, 64))
					}
				}
			}
		}
		if q.Required && value == "" {
			return fmt.Errorf("%s is required", strings.TrimSpace(q.Label))
		}
		if value != "" {
			filtered[q.Key] = value
		}
	}
	app.Answers = filtered
	models.SyncLegacyApplicationFields(app)
	return nil
}
