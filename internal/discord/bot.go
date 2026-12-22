package discord

import (
	"encoding/json"
	"fmt"
	"log"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"tyforms/internal/database"
	"tyforms/internal/models"

	"github.com/bwmarrin/discordgo"
)

const sessionMaxAge = 7 * 24 * time.Hour

var minecraftUsernameRe = regexp.MustCompile(`^[A-Za-z0-9_]{3,16}$`)

const startApplicationButtonID = "start_application"

// PanelConfig holds the configurable content of the panel posted by /applypanel.
type PanelConfig struct {
	Title        string
	Description  string
	ButtonLabel  string
	Color        string
	Footer       string
	ImageURL     string
	ThumbnailURL string
}

// Config holds the Discord bot settings.
type Config struct {
	BotToken        string
	GuildID         string
	NotifyChannelID string
	Panel           PanelConfig
}

// Bot is the Discord application bot. It handles /apply slash commands and the
// DM question flow, then stores completed applications in the shared store.
type Bot struct {
	cfg     Config
	store   *database.SQLiteStore
	session *discordgo.Session
	mu      sync.Mutex
}

// Start connects the Discord bot and registers the /apply command. A nil bot
// is returned when no token is configured.
func Start(cfg Config, store *database.SQLiteStore) (*Bot, error) {
	if strings.TrimSpace(cfg.BotToken) == "" {
		log.Printf("[DISCORD] No bot_token configured, Discord bot disabled")
		return nil, nil
	}

	s, err := discordgo.New("Bot " + cfg.BotToken)
	if err != nil {
		return nil, fmt.Errorf("error creating discord session: %w", err)
	}
	s.Identify.Intents = discordgo.IntentDirectMessages

	b := &Bot{cfg: cfg, store: store, session: s}
	s.AddHandler(b.handleInteraction)
	s.AddHandler(b.handleMessage)

	if err := s.Open(); err != nil {
		return nil, fmt.Errorf("error opening discord session: %w", err)
	}
	log.Printf("[DISCORD] Connected as %s#%s", s.State.User.Username, s.State.User.Discriminator)

	manageGuild := int64(discordgo.PermissionManageGuild)
	dmPermission := false
	commands := []*discordgo.ApplicationCommand{
		{
			Name:        "apply",
			Description: "Apply to join the SMP",
		},
		{
			Name:                     "applypanel",
			Description:              "Send an application panel with a start button",
			DefaultMemberPermissions: &manageGuild,
			DMPermission:             &dmPermission,
			Options: []*discordgo.ApplicationCommandOption{
				{
					Type:        discordgo.ApplicationCommandOptionString,
					Name:        "title",
					Description: "Override the panel title",
					Required:    false,
				},
				{
					Type:        discordgo.ApplicationCommandOptionString,
					Name:        "description",
					Description: "Override the panel description",
					Required:    false,
				},
				{
					Type:        discordgo.ApplicationCommandOptionString,
					Name:        "button",
					Description: "Override the button label",
					Required:    false,
				},
			},
		},
	}
	for _, cmd := range commands {
		if _, err := s.ApplicationCommandCreate(s.State.User.ID, cfg.GuildID, cmd); err != nil {
			log.Printf("[DISCORD] Error registering /%s command: %v", cmd.Name, err)
		} else {
			log.Printf("[DISCORD] Registered /%s command (guild_id=%q)", cmd.Name, cfg.GuildID)
		}
	}

	return b, nil
}

// Close disconnects the bot.
func (b *Bot) Close() {
	if b != nil && b.session != nil {
		b.session.Close()
	}
}

func interactionUser(i *discordgo.InteractionCreate) *discordgo.User {
	if i.Member != nil && i.Member.User != nil {
		return i.Member.User
	}
	return i.User
}

func respondEphemeral(s *discordgo.Session, i *discordgo.InteractionCreate, content string) {
	err := s.InteractionRespond(i.Interaction, &discordgo.InteractionResponse{
		Type: discordgo.InteractionResponseChannelMessageWithSource,
		Data: &discordgo.InteractionResponseData{
			Content: content,
			Flags:   discordgo.MessageFlagsEphemeral,
		},
	})
	if err != nil {
		log.Printf("[DISCORD] Error responding to interaction: %v", err)
	}
}

// discordQuestions returns the enabled questions that should be asked over DM.
// Discord identity is known from the interaction and server membership is
// implied, so those built-in questions are skipped.
func (b *Bot) discordQuestions() ([]*models.ApplicationQuestion, error) {
	enabled, err := b.store.ListEnabledQuestions()
	if err != nil {
		return nil, err
	}
	questions := make([]*models.ApplicationQuestion, 0, len(enabled))
	for _, q := range enabled {
		if q.Key == models.QuestionDiscordUsername || q.Key == models.QuestionJoinedDiscord {
			continue
		}
		questions = append(questions, q)
	}
	return questions, nil
}

func promptFor(q *models.ApplicationQuestion, index, total int) string {
	label := strings.TrimSpace(q.Label)
	marker := ""
	if q.Required {
		marker = " *"
	}
	prompt := fmt.Sprintf("**Question %d/%d:** %s%s", index+1, total, label, marker)
	switch q.Type {
	case models.QuestionTypeBoolean:
		prompt += "\nPlease answer `yes` or `no`."
	case models.QuestionTypeNumber:
		prompt += "\nPlease answer with a number."
	case models.QuestionTypeTimezone:
		prompt += "\nPlease answer with your timezone (e.g. `Europe/Berlin` or `UTC+2`)."
	case models.QuestionTypeHours:
		prompt += "\nPlease answer with the hours you're most likely available for an interview (e.g. `18:00-22:00` or `14:00, 16:00, 20:00`)."
	}
	if !q.Required {
		prompt += "\nType `skip` to leave this blank."
	}
	return prompt
}

func parsePanelColor(value string) int {
	value = strings.TrimSpace(value)
	value = strings.TrimPrefix(value, "#")
	if value == "" {
		return 0x2563EB
	}
	if parsed, err := strconv.ParseInt(value, 16, 32); err == nil {
		return int(parsed)
	}
	return 0x2563EB
}

func (b *Bot) handleInteraction(s *discordgo.Session, i *discordgo.InteractionCreate) {
	switch i.Type {
	case discordgo.InteractionApplicationCommand:
		switch i.ApplicationCommandData().Name {
		case "apply":
			user := interactionUser(i)
			if user == nil || user.Bot {
				return
			}
			b.beginApplication(s, i, user)
		case "applypanel":
			b.sendPanel(s, i)
		}
	case discordgo.InteractionMessageComponent:
		if i.MessageComponentData().CustomID != startApplicationButtonID {
			return
		}
		user := interactionUser(i)
		if user == nil || user.Bot {
			return
		}
		b.beginApplication(s, i, user)
	}
}

func (b *Bot) sendPanel(s *discordgo.Session, i *discordgo.InteractionCreate) {
	if i.GuildID == "" {
		respondEphemeral(s, i, "This command can only be used in a server.")
		return
	}
	if i.Member == nil || i.Member.Permissions&(discordgo.PermissionAdministrator|discordgo.PermissionManageGuild) == 0 {
		respondEphemeral(s, i, "You need the Manage Server permission to use this command.")
		return
	}

	panel := b.cfg.Panel
	for _, opt := range i.ApplicationCommandData().Options {
		value, _ := opt.Value.(string)
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		switch opt.Name {
		case "title":
			panel.Title = value
		case "description":
			panel.Description = value
		case "button":
			panel.ButtonLabel = value
		}
	}

	embed := &discordgo.MessageEmbed{
		Title:       panel.Title,
		Description: panel.Description,
		Color:       parsePanelColor(panel.Color),
	}
	if strings.TrimSpace(panel.Footer) != "" {
		embed.Footer = &discordgo.MessageEmbedFooter{Text: panel.Footer}
	}
	if strings.TrimSpace(panel.ImageURL) != "" {
		embed.Image = &discordgo.MessageEmbedImage{URL: panel.ImageURL}
	}
	if strings.TrimSpace(panel.ThumbnailURL) != "" {
		embed.Thumbnail = &discordgo.MessageEmbedThumbnail{URL: panel.ThumbnailURL}
	}
	buttonLabel := strings.TrimSpace(panel.ButtonLabel)
	if buttonLabel == "" {
		buttonLabel = "Start Application"
	}

	_, err := s.ChannelMessageSendComplex(i.ChannelID, &discordgo.MessageSend{
		Embeds: []*discordgo.MessageEmbed{embed},
		Components: []discordgo.MessageComponent{
			discordgo.ActionsRow{
				Components: []discordgo.MessageComponent{
					discordgo.Button{
						Label:    buttonLabel,
						Style:    discordgo.PrimaryButton,
						CustomID: startApplicationButtonID,
					},
				},
			},
		},
	})
	if err != nil {
		log.Printf("[DISCORD] Error sending application panel: %v", err)
		respondEphemeral(s, i, "Failed to send the application panel.")
		return
	}
	respondEphemeral(s, i, "Application panel sent.")
}

func (b *Bot) beginApplication(s *discordgo.Session, i *discordgo.InteractionCreate, user *discordgo.User) {
	b.mu.Lock()
	defer b.mu.Unlock()

	questions, err := b.discordQuestions()
	if err != nil {
		log.Printf("[DISCORD] Error loading questions: %v", err)
		respondEphemeral(s, i, "Sorry, something went wrong. Please try again later.")
		return
	}
	if len(questions) == 0 {
		respondEphemeral(s, i, "There are no application questions configured right now. Please try again later.")
		return
	}

	session, err := b.store.GetDiscordApplicationSession(user.ID)
	if err != nil {
		log.Printf("[DISCORD] Error loading session for %s: %v", user.ID, err)
		respondEphemeral(s, i, "Sorry, something went wrong. Please try again later.")
		return
	}
	if session != nil && time.Since(session.UpdatedAt) > sessionMaxAge {
		if err := b.store.DeleteDiscordApplicationSession(user.ID); err != nil {
			log.Printf("[DISCORD] Error expiring session for %s: %v", user.ID, err)
		}
		session = nil
	}

	isNew := session == nil
	if isNew {
		session = &models.DiscordApplicationSession{
			DiscordUserID:   user.ID,
			DiscordUsername: user.Username,
			Step:            0,
		}
	} else {
		session.DiscordUsername = user.Username
	}
	if err := b.store.SaveDiscordApplicationSession(session); err != nil {
		log.Printf("[DISCORD] Error saving session for %s: %v", user.ID, err)
		respondEphemeral(s, i, "Sorry, something went wrong. Please try again later.")
		return
	}

	dm, err := s.UserChannelCreate(user.ID)
	if err != nil {
		log.Printf("[DISCORD] Error opening DM with %s: %v", user.ID, err)
		if isNew {
			b.store.DeleteDiscordApplicationSession(user.ID)
		}
		respondEphemeral(s, i, "I couldn't send you a DM. Please allow direct messages from server members and try again.")
		return
	}

	if session.Step >= len(questions) {
		b.submit(s, dm.ID, session)
		respondEphemeral(s, i, "I've finished processing your application in DM.")
		return
	}

	if session.Step == 0 {
		_, err = s.ChannelMessageSend(dm.ID, fmt.Sprintf(
			"Hi <@%s>! Let's get your SMP application started. I'll ask you %d question(s) one at a time. Type `cancel` at any time to stop.\n\n%s",
			user.ID, len(questions), promptFor(questions[0], 0, len(questions)),
		))
	} else {
		_, err = s.ChannelMessageSend(dm.ID, "You already have an application in progress. Continuing where you left off:\n\n"+
			promptFor(questions[session.Step], session.Step, len(questions)))
	}
	if err != nil {
		log.Printf("[DISCORD] Error sending DM to %s: %v", user.ID, err)
		if isNew {
			b.store.DeleteDiscordApplicationSession(user.ID)
		}
		respondEphemeral(s, i, "I couldn't send you a DM. Please allow direct messages from server members and try again.")
		return
	}

	respondEphemeral(s, i, "I've sent you a DM with the application questions. Answer them there to complete your application.")
}

func applyAnswer(session *models.DiscordApplicationSession, q *models.ApplicationQuestion, content string) (bool, string) {
	skip := strings.EqualFold(content, "skip")
	if skip && !q.Required {
		if q.Builtin {
			switch q.Key {
			case models.QuestionMinecraftUsername:
				// never optional; UpdateQuestion enforces required
			case models.QuestionAge:
				session.Age = 0
			case models.QuestionFavoriteAboutMinecraft:
				session.FavoriteAboutMinecraft = ""
			case models.QuestionUnderstandingOfSMP:
				session.UnderstandingOfSMP = ""
			}
		} else {
			delete(session.Answers, q.Key)
		}
		return true, ""
	}

	switch q.Key {
	case models.QuestionMinecraftUsername:
		if !minecraftUsernameRe.MatchString(content) {
			return false, "That doesn't look like a valid Minecraft username (3-16 characters, letters/numbers/underscore). What is your Minecraft username?"
		}
		session.MinecraftUsername = content
		return true, ""
	case models.QuestionAge:
		age, err := strconv.Atoi(content)
		if err != nil || age < 13 || age > 99 {
			return false, "Please enter your age as a number between 13 and 99."
		}
		session.Age = age
		return true, ""
	case models.QuestionFavoriteAboutMinecraft:
		session.FavoriteAboutMinecraft = content
		return true, ""
	case models.QuestionUnderstandingOfSMP:
		session.UnderstandingOfSMP = content
		return true, ""
	}

	value := content
	switch q.Type {
	case models.QuestionTypeNumber:
		if _, err := strconv.ParseFloat(content, 64); err != nil {
			return false, "Please answer with a number."
		}
	case models.QuestionTypeBoolean:
		switch strings.ToLower(content) {
		case "yes", "y", "true", "1":
			value = "true"
		case "no", "n", "false", "0":
			value = "false"
		default:
			return false, "Please answer `yes` or `no`."
		}
	}
	if session.Answers == nil {
		session.Answers = make(map[string]string)
	}
	session.Answers[q.Key] = value
	return true, ""
}

func (b *Bot) handleMessage(s *discordgo.Session, m *discordgo.MessageCreate) {
	if m.Author == nil || m.Author.Bot || m.GuildID != "" {
		return
	}
	content := strings.TrimSpace(m.Content)
	if content == "" {
		return
	}

	b.mu.Lock()
	defer b.mu.Unlock()

	session, err := b.store.GetDiscordApplicationSession(m.Author.ID)
	if err != nil {
		log.Printf("[DISCORD] Error loading session for %s: %v", m.Author.ID, err)
		return
	}
	if session == nil {
		return
	}

	if strings.EqualFold(content, "cancel") {
		if err := b.store.DeleteDiscordApplicationSession(m.Author.ID); err != nil {
			log.Printf("[DISCORD] Error deleting session for %s: %v", m.Author.ID, err)
		}
		s.ChannelMessageSend(m.ChannelID, "Your application has been cancelled. Run `/apply` anytime to start again.")
		return
	}

	questions, err := b.discordQuestions()
	if err != nil {
		log.Printf("[DISCORD] Error loading questions: %v", err)
		s.ChannelMessageSend(m.ChannelID, "Sorry, something went wrong. Please try again later.")
		return
	}
	if session.Step >= len(questions) {
		b.submit(s, m.ChannelID, session)
		return
	}

	q := questions[session.Step]
	ok, retryMessage := applyAnswer(session, q, content)
	if !ok {
		s.ChannelMessageSend(m.ChannelID, retryMessage)
		return
	}

	session.DiscordUsername = m.Author.Username
	session.Step++
	if session.Step >= len(questions) {
		b.submit(s, m.ChannelID, session)
		return
	}
	if err := b.store.SaveDiscordApplicationSession(session); err != nil {
		log.Printf("[DISCORD] Error saving session for %s: %v", m.Author.ID, err)
		s.ChannelMessageSend(m.ChannelID, "Sorry, something went wrong. Please try again later.")
		return
	}
	if _, err := s.ChannelMessageSend(m.ChannelID, promptFor(questions[session.Step], session.Step, len(questions))); err != nil {
		log.Printf("[DISCORD] Error sending next question to %s: %v", m.Author.ID, err)
	}
}

func (b *Bot) submit(s *discordgo.Session, channelID string, session *models.DiscordApplicationSession) {
	app := &models.MinecraftApplication{
		DiscordUsername:        session.DiscordUsername,
		MinecraftUsername:      session.MinecraftUsername,
		Age:                    session.Age,
		FavoriteAboutMinecraft: session.FavoriteAboutMinecraft,
		UnderstandingOfSMP:     session.UnderstandingOfSMP,
		JoinedDiscord:          true,
		SubmissionDate:         time.Now().UTC(),
		IsReviewed:             false,
		AcceptanceStatus:       "pending",
		Answers:                session.Answers,
	}

	if err := b.store.CreateApplication(app); err != nil {
		log.Printf("[DISCORD] Error creating application for %s: %v", session.DiscordUserID, err)
		s.ChannelMessageSend(channelID, "Sorry, something went wrong while submitting your application. Please try again later or use the website.")
		return
	}

	snapshot, _ := json.Marshal(app)
	snapshotStr := string(snapshot)
	if err := b.store.RecordChange(app.ID, nil, "discord-bot", models.ChangeActionCreate, []models.FieldChange{
		{Field: "application", New: &snapshotStr},
	}); err != nil {
		log.Printf("[DISCORD] Error recording change for application %d: %v", app.ID, err)
	}
	if err := b.store.LinkDiscordApplication(session.DiscordUserID, app.ID); err != nil {
		log.Printf("[DISCORD] Error linking application %d to %s: %v", app.ID, session.DiscordUserID, err)
	}
	if err := b.store.DeleteDiscordApplicationSession(session.DiscordUserID); err != nil {
		log.Printf("[DISCORD] Error deleting session for %s: %v", session.DiscordUserID, err)
	}

	if _, err := s.ChannelMessageSend(channelID, fmt.Sprintf(
		"Thanks! Your application (#%d) has been submitted and is pending review. You'll hear back from the staff team soon.",
		app.ID,
	)); err != nil {
		log.Printf("[DISCORD] Error sending confirmation to %s: %v", session.DiscordUserID, err)
	}

	if b.cfg.NotifyChannelID != "" {
		if _, err := s.ChannelMessageSend(b.cfg.NotifyChannelID, fmt.Sprintf(
			"New application **#%d** from <@%s> (Minecraft: **%s**)",
			app.ID, session.DiscordUserID, app.MinecraftUsername,
		)); err != nil {
			log.Printf("[DISCORD] Error sending notification to channel %s: %v", b.cfg.NotifyChannelID, err)
		}
	}
}

func buildStatusMessage(app *models.MinecraftApplication, status string) string {
	var statusLine string
	switch status {
	case "accepted":
		statusLine = "✅ Your application has been **accepted**!"
	case "rejected":
		statusLine = "❌ Your application has been **rejected**."
	case "unreviewed":
		statusLine = "↶ Your application has been reopened for review."
	default:
		statusLine = "Your application is now **pending** review."
	}

	message := fmt.Sprintf("%s\nApplication **#%d** (%s)", statusLine, app.ID, app.MinecraftUsername)
	if app.ReviewNotes != nil && strings.TrimSpace(*app.ReviewNotes) != "" {
		message += "\n**Notes:** " + strings.TrimSpace(*app.ReviewNotes)
	}
	return message
}

// NotifyApplicationStatus DMs the Discord applicant when an admin changes an
// application's review status.
func (b *Bot) NotifyApplicationStatus(app *models.MinecraftApplication, previousStatus string, previousReviewed bool) {
	if b == nil || app == nil {
		return
	}
	newStatus := app.AcceptanceStatus
	if !app.IsReviewed {
		newStatus = "unreviewed"
	}
	oldStatus := previousStatus
	if !previousReviewed {
		oldStatus = "unreviewed"
	}
	if newStatus == oldStatus {
		return
	}
	appCopy := *app
	if app.ReviewNotes != nil {
		notes := *app.ReviewNotes
		appCopy.ReviewNotes = &notes
	}
	go b.sendStatusNotifications(&appCopy, newStatus)
}

func (b *Bot) sendStatusNotifications(app *models.MinecraftApplication, newStatus string) {
	applicationIDs := []int{app.ID}
	for _, linked := range app.LinkedApplications {
		applicationIDs = append(applicationIDs, linked.ID)
	}

	recipientIDs, err := b.store.GetDiscordRecipientIDs(applicationIDs)
	if err != nil {
		log.Printf("[DISCORD] Error looking up recipients for application %d: %v", app.ID, err)
		return
	}

	if len(recipientIDs) == 0 && b.cfg.GuildID != "" {
		recipientIDs = b.resolveRecipientsByUsername(app)
	}

	seen := make(map[string]bool)
	message := buildStatusMessage(app, newStatus)
	for _, userID := range recipientIDs {
		if userID == "" || seen[userID] {
			continue
		}
		seen[userID] = true
		dm, err := b.session.UserChannelCreate(userID)
		if err != nil {
			log.Printf("[DISCORD] Error opening DM for status notification to %s: %v", userID, err)
			continue
		}
		if _, err := b.session.ChannelMessageSend(dm.ID, message); err != nil {
			log.Printf("[DISCORD] Error sending status notification to %s: %v", userID, err)
		}
	}
}

// resolveRecipientsByUsername is a best-effort fallback for applications
// submitted through the website: look up the guild member matching the entered
// Discord username.
func (b *Bot) resolveRecipientsByUsername(app *models.MinecraftApplication) []string {
	names := []string{app.DiscordUsername}
	for _, linked := range app.LinkedApplications {
		names = append(names, linked.DiscordUsername)
	}

	var recipientIDs []string
	seenNames := make(map[string]bool)
	for _, raw := range names {
		name := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(raw)), "@")
		if name == "" || seenNames[name] {
			continue
		}
		seenNames[name] = true

		members, err := b.session.GuildMembersSearch(b.cfg.GuildID, name, 10)
		if err != nil {
			log.Printf("[DISCORD] Error searching guild members for %q: %v", name, err)
			continue
		}
		for _, member := range members {
			if member.User == nil {
				continue
			}
			username := strings.ToLower(member.User.Username)
			globalName := strings.ToLower(member.User.GlobalName)
			if username == name || (globalName != "" && globalName == name) {
				recipientIDs = append(recipientIDs, member.User.ID)
			}
		}
	}
	return recipientIDs
}
