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
		Password string `json:"password"`
		Token    string `json:"token"`
		Label    string `json:"label"`
		Type     string `json:"type"`
		Required bool   `json:"required"`
		Enabled  *bool  `json:"enabled"`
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
	if req.Type == "" {
		req.Type = models.QuestionTypeText
	}

	q, err := h.store.CreateQuestion(req.Label, req.Type, req.Required, enabled)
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
		Password string  `json:"password"`
		Token    string  `json:"token"`
		ID       int     `json:"id"`
		Label    *string `json:"label"`
		Type     *string `json:"type"`
		Required *bool   `json:"required"`
		Enabled  *bool   `json:"enabled"`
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
	if req.Required != nil {
		existing.Required = *req.Required
	}
	if req.Enabled != nil {
		existing.Enabled = *req.Enabled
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
// answers to currently enabled custom questions.
func validateSubmittedApplication(app *models.MinecraftApplication, questions []*models.ApplicationQuestion) error {
	if strings.TrimSpace(app.MinecraftUsername) == "" {
		return fmt.Errorf("Minecraft username is required")
	}

	enabledBuiltin := make(map[string]bool)
	for _, q := range questions {
		enabledBuiltin[q.Key] = true
	}
	if !enabledBuiltin[models.QuestionAge] {
		app.Age = 0
	}
	if !enabledBuiltin[models.QuestionDiscordUsername] {
		app.DiscordUsername = ""
	}
	if !enabledBuiltin[models.QuestionFavoriteAboutMinecraft] {
		app.FavoriteAboutMinecraft = ""
	}
	if !enabledBuiltin[models.QuestionUnderstandingOfSMP] {
		app.UnderstandingOfSMP = ""
	}
	if !enabledBuiltin[models.QuestionJoinedDiscord] {
		app.JoinedDiscord = false
	}

	filtered := make(map[string]string)
	for _, q := range questions {
		switch q.Key {
		case models.QuestionDiscordUsername:
			if q.Required && strings.TrimSpace(app.DiscordUsername) == "" {
				return fmt.Errorf("%s is required", strings.TrimSpace(q.Label))
			}
		case models.QuestionMinecraftUsername:
			// always required and validated above
		case models.QuestionAge:
			if q.Required && (app.Age < 13 || app.Age > 99) {
				return fmt.Errorf("Please enter an age between 13 and 99")
			}
		case models.QuestionFavoriteAboutMinecraft:
			if q.Required && strings.TrimSpace(app.FavoriteAboutMinecraft) == "" {
				return fmt.Errorf("%s is required", strings.TrimSpace(q.Label))
			}
		case models.QuestionUnderstandingOfSMP:
			if q.Required && strings.TrimSpace(app.UnderstandingOfSMP) == "" {
				return fmt.Errorf("%s is required", strings.TrimSpace(q.Label))
			}
		case models.QuestionJoinedDiscord:
			// boolean answer; no extra validation
		default:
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
					if _, err := strconv.ParseFloat(value, 64); err != nil {
						return fmt.Errorf("%s must be a number", strings.TrimSpace(q.Label))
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
	}
	app.Answers = filtered
	return nil
}
