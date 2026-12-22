package models

import "time"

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
