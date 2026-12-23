package models

import (
	"strconv"
	"strings"
	"time"
)

// MinecraftApplication represents a player's application to join the SMP
type MinecraftApplication struct {
	ID                     int                 `json:"id"`
	DiscordUsername        string              `json:"discordUsername"`
	MinecraftUsername      string              `json:"minecraftUsername"`
	Age                    int                 `json:"age"`
	FavoriteAboutMinecraft string              `json:"favoriteAboutMinecraft"`
	UnderstandingOfSMP     string              `json:"understandingOfSMP"`
	JoinedDiscord          bool                `json:"joinedDiscord"`
	SubmissionDate         time.Time           `json:"submissionDate"`
	IsReviewed             bool                `json:"isReviewed"`
	ReviewedAt             *time.Time          `json:"reviewedAt,omitempty"`
	ReviewNotes            *string             `json:"reviewNotes,omitempty"`
	AcceptanceStatus       string              `json:"acceptanceStatus"`
	Answers                map[string]string   `json:"answers,omitempty"`
	LinkedApplications     []LinkedApplication `json:"linkedApplications,omitempty"`
	FromDiscord            bool                `json:"fromDiscord,omitempty"`
}

// SyncLegacyApplicationFields mirrors answers to the fixed application columns
// used by search, statistics, and exports. Keys that are not present in Answers
// leave their legacy column empty.
func SyncLegacyApplicationFields(app *MinecraftApplication) {
	answers := app.Answers
	if answers == nil {
		answers = map[string]string{}
	}
	app.DiscordUsername = answers[QuestionDiscordUsername]
	app.MinecraftUsername = answers[QuestionMinecraftUsername]
	app.FavoriteAboutMinecraft = answers[QuestionFavoriteAboutMinecraft]
	app.UnderstandingOfSMP = answers[QuestionUnderstandingOfSMP]
	app.Age = 0
	if raw := strings.TrimSpace(answers[QuestionAge]); raw != "" {
		if age, err := strconv.Atoi(raw); err == nil {
			app.Age = age
		}
	}
	switch strings.ToLower(strings.TrimSpace(answers[QuestionJoinedDiscord])) {
	case "true", "yes", "y", "1":
		app.JoinedDiscord = true
	default:
		app.JoinedDiscord = false
	}
}

// LinkedApplication is a compact summary of another application submitted by
// the same person (matched by Discord or Minecraft username).
type LinkedApplication struct {
	ID                int       `json:"id"`
	DiscordUsername   string    `json:"discordUsername"`
	MinecraftUsername string    `json:"minecraftUsername"`
	SubmissionDate    time.Time `json:"submissionDate"`
	IsReviewed        bool      `json:"isReviewed"`
	AcceptanceStatus  string    `json:"acceptanceStatus"`
}
