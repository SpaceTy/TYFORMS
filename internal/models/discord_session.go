package models

import "time"

// DiscordApplicationSession tracks an in-progress DM application started with
// the /apply slash command. Step is the index of the question being answered.
type DiscordApplicationSession struct {
	DiscordUserID          string            `json:"discordUserId"`
	DiscordUsername        string            `json:"discordUsername"`
	Step                   int               `json:"step"`
	MinecraftUsername      string            `json:"minecraftUsername"`
	Age                    int               `json:"age"`
	FavoriteAboutMinecraft string            `json:"favoriteAboutMinecraft"`
	UnderstandingOfSMP     string            `json:"understandingOfSMP"`
	JoinedDiscord          bool              `json:"joinedDiscord"`
	AwaitingMCConfirm      bool              `json:"awaitingMcConfirm"`
	Answers                map[string]string `json:"answers,omitempty"`
	UpdatedAt              time.Time         `json:"updatedAt"`
}
