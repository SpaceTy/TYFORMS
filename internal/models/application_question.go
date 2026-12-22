package models

// ApplicationQuestion is a configurable question on the application form.
// Built-in questions map to the original fixed columns of the applications
// table; custom questions store their answers in application_answers.
type ApplicationQuestion struct {
	ID       int    `json:"id"`
	Key      string `json:"key"`
	Label    string `json:"label"`
	Type     string `json:"type"`
	Required bool   `json:"required"`
	Position int    `json:"position"`
	Enabled  bool   `json:"enabled"`
	Builtin  bool   `json:"builtin"`
}

// Built-in question keys mapped to the fixed application columns.
const (
	QuestionDiscordUsername        = "discordUsername"
	QuestionMinecraftUsername      = "minecraftUsername"
	QuestionAge                    = "age"
	QuestionFavoriteAboutMinecraft = "favoriteAboutMinecraft"
	QuestionUnderstandingOfSMP     = "understandingOfSMP"
	QuestionJoinedDiscord          = "joinedDiscord"
)

// QuestionTypes lists the supported custom question input types.
const (
	QuestionTypeText     = "text"
	QuestionTypeTextarea = "textarea"
	QuestionTypeNumber   = "number"
	QuestionTypeBoolean  = "boolean"
	QuestionTypeTimezone = "timezone"
	QuestionTypeHours    = "hours"
)
