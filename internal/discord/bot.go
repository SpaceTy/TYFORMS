package discord

import (
	"encoding/json"
	"fmt"
	"log"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	_ "time/tzdata"
	"tyforms/internal/database"
	"tyforms/internal/models"

	"github.com/bwmarrin/discordgo"
)

const sessionMaxAge = 7 * 24 * time.Hour

var minecraftUsernameRe = regexp.MustCompile(`^[A-Za-z0-9_]{3,16}$`)

const startApplicationButtonID = "start_application"

const (
	tzPickPrefix = "tzpick"
	tzPagePrefix = "tzpage"
	tzBackPrefix = "tzback"
)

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

// discordQuestions returns all enabled questions that should be asked over DM.
// The Discord username is taken from the Discord account and never asked.
func (b *Bot) discordQuestions() ([]*models.ApplicationQuestion, error) {
	all, err := b.store.ListEnabledQuestions()
	if err != nil {
		return nil, err
	}
	questions := make([]*models.ApplicationQuestion, 0, len(all))
	for _, q := range all {
		if q.Key == models.QuestionDiscordUsername {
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
		if q.Subtype == models.QuestionSubtypeSlider && q.RangeMin != nil && q.RangeMax != nil {
			prompt += fmt.Sprintf("\nPlease answer with a number between %s and %s.",
				strconv.FormatFloat(*q.RangeMin, 'f', -1, 64),
				strconv.FormatFloat(*q.RangeMax, 'f', -1, 64))
		} else {
			prompt += "\nPlease answer with a number."
		}
	case models.QuestionTypeTimezone:
		prompt += "\nPlease select your timezone using the menu below."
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
		data := i.MessageComponentData()
		if data.CustomID == startApplicationButtonID {
			user := interactionUser(i)
			if user == nil || user.Bot {
				return
			}
			b.beginApplication(s, i, user)
			return
		}
		if strings.HasPrefix(data.CustomID, tzPickPrefix+":") ||
			strings.HasPrefix(data.CustomID, tzPagePrefix+":") ||
			strings.HasPrefix(data.CustomID, tzBackPrefix+":") {
			b.handleTimezoneComponent(s, i, data)
		}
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

	if session.AwaitingMCConfirm {
		if _, err := s.ChannelMessageSend(dm.ID, duplicateWarningMessage(session.MinecraftUsername)); err != nil {
			log.Printf("[DISCORD] Error sending DM to %s: %v", user.ID, err)
			if isNew {
				b.store.DeleteDiscordApplicationSession(user.ID)
			}
			respondEphemeral(s, i, "I couldn't send you a DM. Please allow direct messages from server members and try again.")
			return
		}
		respondEphemeral(s, i, "I've sent you a DM with the application questions. Answer them there to complete your application.")
		return
	}

	var intro string
	if session.Step == 0 {
		intro = fmt.Sprintf(
			"Hi <@%s>! Let's get your SMP application started. I'll ask you %d question(s) one at a time. Type `cancel` at any time to stop.",
			user.ID, len(questions),
		)
	} else {
		intro = "You already have an application in progress. Continuing where you left off:"
	}
	if _, err := s.ChannelMessageSend(dm.ID, intro); err != nil {
		log.Printf("[DISCORD] Error sending DM to %s: %v", user.ID, err)
		if isNew {
			b.store.DeleteDiscordApplicationSession(user.ID)
		}
		respondEphemeral(s, i, "I couldn't send you a DM. Please allow direct messages from server members and try again.")
		return
	}
	if err := b.sendQuestionPrompt(s, dm.ID, session, questions); err != nil {
		log.Printf("[DISCORD] Error sending question to %s: %v", user.ID, err)
	}

	respondEphemeral(s, i, "I've sent you a DM with the application questions. Answer them there to complete your application.")
}

func applyAnswer(session *models.DiscordApplicationSession, q *models.ApplicationQuestion, content string) (bool, string) {
	skip := strings.EqualFold(content, "skip")
	if skip && !q.Required {
		if session.Answers != nil {
			delete(session.Answers, q.Key)
		}
		if q.Key == models.QuestionMinecraftUsername {
			session.MinecraftUsername = ""
		}
		return true, ""
	}

	value := content
	if q.Key == models.QuestionMinecraftUsername {
		if !minecraftUsernameRe.MatchString(content) {
			return false, "That doesn't look like a valid Minecraft username (3-16 characters, letters/numbers/underscore). What is your Minecraft username?"
		}
		session.MinecraftUsername = content
	}
	switch q.Type {
	case models.QuestionTypeTimezone:
		if !isValidTimezone(content) {
			return false, "Please select a valid timezone from the menu."
		}
	case models.QuestionTypeNumber:
		parsed, err := strconv.ParseFloat(content, 64)
		if err != nil {
			return false, "Please answer with a number."
		}
		if q.Subtype == models.QuestionSubtypeSlider && q.RangeMin != nil && q.RangeMax != nil {
			if parsed < *q.RangeMin || parsed > *q.RangeMax {
				return false, fmt.Sprintf("Please answer with a number between %s and %s.",
					strconv.FormatFloat(*q.RangeMin, 'f', -1, 64),
					strconv.FormatFloat(*q.RangeMax, 'f', -1, 64))
			}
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
	if len(questions) == 0 {
		return
	}

	if session.AwaitingMCConfirm {
		if !strings.EqualFold(content, "confirm") {
			s.ChannelMessageSend(m.ChannelID, duplicateWarningMessage(session.MinecraftUsername))
			return
		}
		session.AwaitingMCConfirm = false
		session.Step++
		if err := b.store.SaveDiscordApplicationSession(session); err != nil {
			log.Printf("[DISCORD] Error saving session for %s: %v", m.Author.ID, err)
			s.ChannelMessageSend(m.ChannelID, "Sorry, something went wrong. Please try again later.")
			return
		}
		if session.Step >= len(questions) {
			b.submit(s, m.ChannelID, session)
			return
		}
		if err := b.sendQuestionPrompt(s, m.ChannelID, session, questions); err != nil {
			log.Printf("[DISCORD] Error sending next question to %s: %v", m.Author.ID, err)
		}
		return
	}

	if session.Step >= len(questions) {
		b.submit(s, m.ChannelID, session)
		return
	}

	q := questions[session.Step]
	if q.Type == models.QuestionTypeTimezone {
		if err := b.sendQuestionPrompt(s, m.ChannelID, session, questions); err != nil {
			log.Printf("[DISCORD] Error sending timezone selector to %s: %v", m.Author.ID, err)
		}
		return
	}

	ok, retryMessage := applyAnswer(session, q, content)
	if !ok {
		s.ChannelMessageSend(m.ChannelID, retryMessage)
		return
	}

	session.DiscordUsername = m.Author.Username
	if q.Key == models.QuestionMinecraftUsername {
		count, err := b.store.CountApplicationsByMinecraftUsername(session.MinecraftUsername)
		if err != nil {
			log.Printf("[DISCORD] Error checking existing applications for %q: %v", session.MinecraftUsername, err)
		} else if count > 0 {
			session.AwaitingMCConfirm = true
			if err := b.store.SaveDiscordApplicationSession(session); err != nil {
				log.Printf("[DISCORD] Error saving session for %s: %v", m.Author.ID, err)
				s.ChannelMessageSend(m.ChannelID, "Sorry, something went wrong. Please try again later.")
				return
			}
			s.ChannelMessageSend(m.ChannelID, duplicateWarningMessage(session.MinecraftUsername))
			return
		}
	}

	session.Step++
	if err := b.store.SaveDiscordApplicationSession(session); err != nil {
		log.Printf("[DISCORD] Error saving session for %s: %v", m.Author.ID, err)
		s.ChannelMessageSend(m.ChannelID, "Sorry, something went wrong. Please try again later.")
		return
	}
	if session.Step >= len(questions) {
		b.submit(s, m.ChannelID, session)
		return
	}
	if err := b.sendQuestionPrompt(s, m.ChannelID, session, questions); err != nil {
		log.Printf("[DISCORD] Error sending next question to %s: %v", m.Author.ID, err)
	}
}

func (b *Bot) submit(s *discordgo.Session, channelID string, session *models.DiscordApplicationSession) {
	answers := make(map[string]string, len(session.Answers)+1)
	for key, value := range session.Answers {
		answers[key] = value
	}
	// Discord applications automatically use the applicant's Discord username.
	answers[models.QuestionDiscordUsername] = session.DiscordUsername
	app := &models.MinecraftApplication{
		SubmissionDate:   time.Now().UTC(),
		IsReviewed:       false,
		AcceptanceStatus: "pending",
		Answers:          answers,
	}
	models.SyncLegacyApplicationFields(app)
	if _, ok := answers[models.QuestionMinecraftUsername]; !ok {
		app.MinecraftUsername = session.MinecraftUsername
	}
	if _, ok := answers[models.QuestionJoinedDiscord]; !ok {
		app.JoinedDiscord = true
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

func duplicateWarningMessage(username string) string {
	return fmt.Sprintf(
		"⚠️ **You have already applied with the Minecraft username `%s`.**\n\n"+
			"Do **not** submit another application unless you have a serious, valid reason to do so. "+
			"Re-applying without a good reason — for example, just hoping for a different result — **will be rejected because of this**.\n\n"+
			"If you have a genuine, serious reason to apply again, type `CONFIRM` to continue. Otherwise, type `cancel` to stop.",
		username,
	)
}

func timezonePrompt(q *models.ApplicationQuestion, index, total int) string {
	label := strings.TrimSpace(q.Label)
	marker := ""
	if q.Required {
		marker = " *"
	}
	return fmt.Sprintf("**Question %d/%d:** %s%s", index+1, total, label, marker)
}

func regionOfTimezone(zone string) string {
	if idx := strings.Index(zone, "/"); idx > 0 {
		return zone[:idx]
	}
	return "UTC"
}

func timezoneRegions() []string {
	seen := make(map[string]bool)
	var regions []string
	for _, zone := range allTimezones {
		region := regionOfTimezone(zone)
		if !seen[region] {
			seen[region] = true
			regions = append(regions, region)
		}
	}
	sort.Strings(regions)
	return regions
}

func zonesInRegion(region string) []string {
	if region == "common" {
		return commonTimezones
	}
	var zones []string
	for _, zone := range allTimezones {
		if regionOfTimezone(zone) == region {
			zones = append(zones, zone)
		}
	}
	sort.Strings(zones)
	return zones
}

func isValidTimezone(value string) bool {
	for _, zone := range allTimezones {
		if zone == value {
			return true
		}
	}
	return false
}

func timezoneLabel(zone string) string {
	loc, err := time.LoadLocation(zone)
	if err != nil {
		return zone
	}
	_, offsetSeconds := time.Now().In(loc).Zone()
	sign := "+"
	if offsetSeconds < 0 {
		sign = "-"
		offsetSeconds = -offsetSeconds
	}
	return fmt.Sprintf("%s (UTC%s%02d:%02d)", zone, sign, offsetSeconds/3600, (offsetSeconds%3600)/60)
}

func buildTimezoneSelector(q *models.ApplicationQuestion, step, totalQuestions int, mode, region string, page int) (string, []discordgo.MessageComponent) {
	header := timezonePrompt(q, step, totalQuestions)

	if mode == "regions" || region == "" {
		options := []discordgo.SelectMenuOption{{
			Label:       "Common timezones (quick pick)",
			Value:       "common",
			Description: "Frequently used timezones",
		}}
		for _, reg := range timezoneRegions() {
			options = append(options, discordgo.SelectMenuOption{
				Label:       reg,
				Value:       reg,
				Description: fmt.Sprintf("%d timezones", len(zonesInRegion(reg))),
			})
		}
		menu := discordgo.SelectMenu{
			MenuType:    discordgo.StringSelectMenu,
			CustomID:    fmt.Sprintf("%s:%d:regions", tzPickPrefix, step),
			Placeholder: "Choose a region",
			Options:     options,
		}
		return header + "\nChoose your region or a common timezone from the menu below.",
			[]discordgo.MessageComponent{discordgo.ActionsRow{Components: []discordgo.MessageComponent{menu}}}
	}

	zones := zonesInRegion(region)
	pageSize := 25
	totalPages := (len(zones) + pageSize - 1) / pageSize
	if totalPages < 1 {
		totalPages = 1
	}
	if page < 0 {
		page = 0
	}
	if page >= totalPages {
		page = totalPages - 1
	}
	start := page * pageSize
	end := start + pageSize
	if end > len(zones) {
		end = len(zones)
	}
	options := make([]discordgo.SelectMenuOption, 0, end-start)
	for _, zone := range zones[start:end] {
		options = append(options, discordgo.SelectMenuOption{
			Label: timezoneLabel(zone),
			Value: zone,
		})
	}
	if len(options) == 0 {
		options = append(options, discordgo.SelectMenuOption{Label: "UTC (UTC+00:00)", Value: "UTC"})
	}
	menu := discordgo.SelectMenu{
		MenuType:    discordgo.StringSelectMenu,
		CustomID:    fmt.Sprintf("%s:%d:zones:%s:%d", tzPickPrefix, step, region, page),
		Placeholder: "Select your timezone",
		Options:     options,
	}

	back := discordgo.Button{
		Label:    "Change region",
		Style:    discordgo.SecondaryButton,
		CustomID: fmt.Sprintf("%s:%d", tzBackPrefix, step),
	}
	navButtons := []discordgo.MessageComponent{back}
	if totalPages > 1 {
		prev := discordgo.Button{
			Label:    "Previous",
			Style:    discordgo.SecondaryButton,
			CustomID: fmt.Sprintf("%s:%d:%s:%d", tzPagePrefix, step, region, page-1),
			Disabled: page <= 0,
		}
		next := discordgo.Button{
			Label:    "Next",
			Style:    discordgo.SecondaryButton,
			CustomID: fmt.Sprintf("%s:%d:%s:%d", tzPagePrefix, step, region, page+1),
			Disabled: page >= totalPages-1,
		}
		navButtons = append(navButtons, prev, next)
	}

	components := []discordgo.MessageComponent{
		discordgo.ActionsRow{Components: []discordgo.MessageComponent{menu}},
		discordgo.ActionsRow{Components: navButtons},
	}

	regionDisplay := region
	if region == "common" {
		regionDisplay = "Common timezones"
	}
	content := fmt.Sprintf("%s\nChoose your timezone (**%s**):", header, regionDisplay)
	if totalPages > 1 {
		content = fmt.Sprintf("%s\nChoose your timezone (**%s**, page %d/%d):", header, regionDisplay, page+1, totalPages)
	}
	return content, components
}

func (b *Bot) sendQuestionPrompt(s *discordgo.Session, channelID string, session *models.DiscordApplicationSession, questions []*models.ApplicationQuestion) error {
	q := questions[session.Step]
	if q.Type == models.QuestionTypeTimezone {
		content, components := buildTimezoneSelector(q, session.Step, len(questions), "regions", "", 0)
		_, err := s.ChannelMessageSendComplex(channelID, &discordgo.MessageSend{
			Content:    content,
			Components: components,
		})
		return err
	}
	_, err := s.ChannelMessageSend(channelID, promptFor(q, session.Step, len(questions)))
	return err
}

func respondUpdateMessage(s *discordgo.Session, i *discordgo.InteractionCreate, content string, components []discordgo.MessageComponent) {
	err := s.InteractionRespond(i.Interaction, &discordgo.InteractionResponse{
		Type: discordgo.InteractionResponseUpdateMessage,
		Data: &discordgo.InteractionResponseData{
			Content:    content,
			Components: components,
		},
	})
	if err != nil {
		log.Printf("[DISCORD] Error updating component message: %v", err)
	}
}

func (b *Bot) handleTimezoneComponent(s *discordgo.Session, i *discordgo.InteractionCreate, data discordgo.MessageComponentInteractionData) {
	user := interactionUser(i)
	if user == nil || user.Bot {
		return
	}

	b.mu.Lock()
	defer b.mu.Unlock()

	session, err := b.store.GetDiscordApplicationSession(user.ID)
	if err != nil {
		log.Printf("[DISCORD] Error loading session for %s: %v", user.ID, err)
		respondEphemeral(s, i, "Sorry, something went wrong. Please try again later.")
		return
	}
	if session == nil {
		respondEphemeral(s, i, "This application session has expired. Run `/apply` to start again.")
		return
	}
	questions, err := b.discordQuestions()
	if err != nil {
		log.Printf("[DISCORD] Error loading questions: %v", err)
		respondEphemeral(s, i, "Sorry, something went wrong. Please try again later.")
		return
	}
	if session.Step >= len(questions) {
		respondEphemeral(s, i, "This question has already been answered.")
		return
	}
	q := questions[session.Step]
	if q.Type != models.QuestionTypeTimezone {
		respondEphemeral(s, i, "This timezone selector is no longer active.")
		return
	}

	parts := strings.Split(data.CustomID, ":")
	if len(parts) < 2 {
		return
	}
	step, err := strconv.Atoi(parts[1])
	if err != nil || step != session.Step {
		respondEphemeral(s, i, "This timezone selector is no longer active.")
		return
	}

	switch parts[0] {
	case tzPickPrefix:
		switch parts[2] {
		case "regions":
			if len(data.Values) == 0 {
				return
			}
			content, components := buildTimezoneSelector(q, session.Step, len(questions), "zones", data.Values[0], 0)
			respondUpdateMessage(s, i, content, components)
		case "zones":
			if len(data.Values) == 0 {
				return
			}
			value := data.Values[0]
			ok, retryMessage := applyAnswer(session, q, value)
			if !ok {
				respondEphemeral(s, i, retryMessage)
				return
			}
			respondUpdateMessage(s, i, fmt.Sprintf("✅ Timezone selected: `%s`", value), nil)
			session.Step++
			if err := b.store.SaveDiscordApplicationSession(session); err != nil {
				log.Printf("[DISCORD] Error saving session for %s: %v", user.ID, err)
				return
			}
			if session.Step >= len(questions) {
				b.submit(s, i.ChannelID, session)
				return
			}
			if err := b.sendQuestionPrompt(s, i.ChannelID, session, questions); err != nil {
				log.Printf("[DISCORD] Error sending next question to %s: %v", user.ID, err)
			}
		}
	case tzPagePrefix:
		if len(parts) < 4 {
			return
		}
		region := parts[2]
		page, _ := strconv.Atoi(parts[3])
		content, components := buildTimezoneSelector(q, session.Step, len(questions), "zones", region, page)
		respondUpdateMessage(s, i, content, components)
	case tzBackPrefix:
		content, components := buildTimezoneSelector(q, session.Step, len(questions), "regions", "", 0)
		respondUpdateMessage(s, i, content, components)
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
