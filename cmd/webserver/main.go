package main

import (
	"log"
	"net/http"
	"tyforms/internal/config"
	"tyforms/internal/database"
	"tyforms/internal/discord"
	"tyforms/internal/frontend"
	"tyforms/internal/handlers"
)

func main() {
	log.Printf("Starting server initialization")

	// Load configuration
	cfg, err := config.LoadConfig(config.GetConfigPath())
	if err != nil {
		log.Fatalf("Error loading config: %v", err)
	}
	log.Printf("Configuration loaded: admin.username=%q, admin.password len=%d, database.path=%q", cfg.Admin.Username, len(cfg.Admin.Password), cfg.Database.Path)

	// Initialize database
	log.Printf("Initializing database connection to: %s", cfg.Database.Path)
	store, err := database.NewSQLiteStore(cfg.Database.Path)
	if err != nil {
		log.Fatalf("Error initializing database: %v", err)
	}
	defer store.Close()
	log.Printf("Database connection established successfully")

	// Seed the initial root admin account from the configured credentials (no-op if admins already exist)
	if err := store.EnsureSeedAdmin(cfg.Admin.Username, cfg.Admin.Password); err != nil {
		log.Fatalf("Error seeding initial admin account: %v", err)
	}

	// Initialize handler
	log.Printf("Initializing application handler")
	handler := handlers.NewApplicationHandler(store, cfg.Admin.Username, cfg.Admin.Password)

	// Set up routes
	log.Printf("Setting up HTTP routes")
	http.HandleFunc("/api/auth/login", handler.Login)
	http.HandleFunc("/api/auth/verify", handler.Login) // legacy endpoint, same behavior
	http.HandleFunc("/api/auth/validate", handler.ValidateToken)
	http.HandleFunc("/api/auth/refresh", handler.RefreshSession)
	http.HandleFunc("/api/auth/logout", handler.Logout)
	http.HandleFunc("/api/auth/admins/list", handler.ListAdmins)
	http.HandleFunc("/api/auth/admins/create", handler.CreateAdmin)
	http.HandleFunc("/api/auth/admins/delete", handler.DeleteAdmin)
	http.HandleFunc("/api/auth/admins/password", handler.ChangeAdminPassword)
	http.HandleFunc("/api/auth/admins/permissions", handler.SetAdminPermissions)
	http.HandleFunc("/api/application", handler.CreateApplication)
	http.HandleFunc("/api/application/questions", handler.GetPublicQuestions)
	http.HandleFunc("/api/application/check-username", handler.CheckMinecraftUsername)
	http.HandleFunc("/api/application/questions/list", handler.ListQuestions)
	http.HandleFunc("/api/application/questions/create", handler.CreateQuestion)
	http.HandleFunc("/api/application/questions/update", handler.UpdateQuestion)
	http.HandleFunc("/api/application/questions/move", handler.MoveQuestion)
	http.HandleFunc("/api/application/questions/delete", handler.DeleteQuestion)
	http.HandleFunc("/api/application/list", handler.GetApplications)
	http.HandleFunc("/api/application/hasnew", handler.HasNewApplications)
	http.HandleFunc("/api/application/stats", handler.GetApplicationStatistics)
	http.HandleFunc("/api/application/export", handler.ExportApplications)
	http.HandleFunc("/api/application/review", handler.ReviewApplication)
	http.HandleFunc("/api/application/update", handler.UpdateApplication)
	http.HandleFunc("/api/application/delete", handler.DeleteApplication)
	http.HandleFunc("/api/application/unreview", handler.UnreviewApplication)
	http.HandleFunc("/api/application/history", handler.GetApplicationHistory)
	http.HandleFunc("/api/application/changes", handler.GetRecentChanges)

	http.Handle("/", frontend.Files("wwwroot", false))

	// Start the Discord bot (/apply + DM application flow) when configured
	bot, err := discord.Start(discord.Config{
		BotToken:        cfg.Discord.BotToken,
		GuildID:         cfg.Discord.GuildID,
		NotifyChannelID: cfg.Discord.NotifyChannelID,
		Panel: discord.PanelConfig{
			Title:        cfg.Discord.Panel.Title,
			Description:  cfg.Discord.Panel.Description,
			ButtonLabel:  cfg.Discord.Panel.ButtonLabel,
			Color:        cfg.Discord.Panel.Color,
			Footer:       cfg.Discord.Panel.Footer,
			ImageURL:     cfg.Discord.Panel.ImageURL,
			ThumbnailURL: cfg.Discord.Panel.ThumbnailURL,
		},
	}, store)
	if err != nil {
		log.Printf("Error starting Discord bot: %v", err)
	}
	if bot != nil {
		handler.SetNotifier(bot)
		defer bot.Close()
	}

	// Start server
	log.Printf("Server starting on port %d", cfg.Server.Port)
	if err := http.ListenAndServe(":5099", nil); err != nil {
		log.Fatalf("Error starting server: %v", err)
	}
}
