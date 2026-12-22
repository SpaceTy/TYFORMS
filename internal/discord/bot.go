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

// Config holds the Discord bot settings.
type Config struct {
	BotToken        string
	GuildID         string
	NotifyChannelID string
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

	cmd := &discordgo.ApplicationCommand{
		Name:        "apply",
		Description: "Apply to join the SMP",
	}
	if _, err := s.ApplicationCommandCreate(s.State.User.ID, cfg.GuildID, cmd); err != nil {
		log.Printf("[DISCORD] Error registering /apply command: %v", err)
	} else {
		log.Printf("[DISCORD] Registered /apply command (guild_id=%q)", cfg.GuildID)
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
	if q.Type == models.QuestionTypeBoolean {
		prompt += "\nPlease answer `yes` or `no`."
	} else if q.Type == models.QuestionTypeNumber {
		prompt += "\nPlease answer with a number."
	}
	if !q.Required {
		prompt += "\nType `skip` to leave this blank."
	}
	return prompt
}

func (b *Bot) handleInteraction(s *discordgo.Session, i *discordgo.InteractionCreate) {
	if i.Type != discordgo.InteractionApplicationCommand {
		return
	}
	if i.ApplicationCommandData().Name != "apply" {
		return
	}
	user := interactionUser(i)
	if user == nil || user.Bot {
		return
	}

	b.mu.Lock()
	defer b.mu.Unlock()

	if appID, ok, err := b.store.GetDiscordApplicationID(user.ID); err != nil {
		log.Printf("[DISCORD] Error checking existing application for %s: %v", user.ID, err)
		respondEphemeral(s, i, "Sorry, something went wrong. Please try again later.")
		return
	} else if ok {
		respondEphemeral(s, i, fmt.Sprintf("You have already submitted an application (#%d).", appID))
		return
	}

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
		if strings.Contains(err.Error(), "UNIQUE constraint failed: applications.minecraft_username") {
			questions, qErr := b.discordQuestions()
			reset := &models.DiscordApplicationSession{
				DiscordUserID:   session.DiscordUserID,
				DiscordUsername: session.DiscordUsername,
				Step:            0,
			}
			if err := b.store.SaveDiscordApplicationSession(reset); err != nil {
				log.Printf("[DISCORD] Error resetting session for %s: %v", session.DiscordUserID, err)
			}
			msg := fmt.Sprintf("An application with the Minecraft username **%s** already exists. Let's try again with a different username.", session.MinecraftUsername)
			if qErr == nil && len(questions) > 0 {
				msg += "\n\n" + promptFor(questions[0], 0, len(questions))
			}
			s.ChannelMessageSend(channelID, msg)
			return
		}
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
