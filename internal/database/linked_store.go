package database

import (
	"fmt"
	"sort"
	"strings"
	"time"
	"tyforms/internal/models"
)

type linkedCandidate struct {
	id                int
	discordUsername   string
	minecraftUsername string
	submissionDate    time.Time
	isReviewed        bool
	acceptanceStatus  string
}

func normalizeIdentity(value string) string {
	return strings.ToLower(strings.TrimSpace(value))
}

// attachLinkedApplications finds other applications submitted by the same
// person (matching normalized Discord or Minecraft username) and attaches
// compact summaries to each application.
func (s *SQLiteStore) attachLinkedApplications(applications []*models.MinecraftApplication) error {
	if len(applications) == 0 {
		return nil
	}

	discordNames := make(map[string]bool)
	minecraftNames := make(map[string]bool)
	requested := make(map[int]*models.MinecraftApplication, len(applications))
	for _, app := range applications {
		requested[app.ID] = app
		if name := normalizeIdentity(app.DiscordUsername); name != "" {
			discordNames[name] = true
		}
		if name := normalizeIdentity(app.MinecraftUsername); name != "" {
			minecraftNames[name] = true
		}
	}

	var conditions []string
	var args []any
	if len(discordNames) > 0 {
		placeholders := make([]string, 0, len(discordNames))
		for name := range discordNames {
			placeholders = append(placeholders, "?")
			args = append(args, name)
		}
		conditions = append(conditions, "lower(trim(discord_username)) IN ("+strings.Join(placeholders, ",")+")")
	}
	if len(minecraftNames) > 0 {
		placeholders := make([]string, 0, len(minecraftNames))
		for name := range minecraftNames {
			placeholders = append(placeholders, "?")
			args = append(args, name)
		}
		conditions = append(conditions, "lower(trim(minecraft_username)) IN ("+strings.Join(placeholders, ",")+")")
	}
	if len(conditions) == 0 {
		return nil
	}

	rows, err := s.db.Query(`
		SELECT id, discord_username, minecraft_username, submission_date, is_reviewed, acceptance_status
		FROM applications WHERE `+strings.Join(conditions, " OR "), args...)
	if err != nil {
		return fmt.Errorf("error loading linked applications: %w", err)
	}
	defer rows.Close()

	candidates := make(map[int]*linkedCandidate)
	parent := make(map[int]int)
	var find func(int) int
	find = func(id int) int {
		if parent[id] != id {
			parent[id] = find(parent[id])
		}
		return parent[id]
	}
	union := func(a, b int) {
		ra, rb := find(a), find(b)
		if ra != rb {
			parent[rb] = ra
		}
	}
	keyOwner := make(map[string]int)

	for rows.Next() {
		c := &linkedCandidate{}
		if err := rows.Scan(&c.id, &c.discordUsername, &c.minecraftUsername, &c.submissionDate, &c.isReviewed, &c.acceptanceStatus); err != nil {
			return fmt.Errorf("error scanning linked application: %w", err)
		}
		candidates[c.id] = c
		parent[c.id] = c.id

		keys := []string{}
		if name := normalizeIdentity(c.discordUsername); name != "" {
			keys = append(keys, "d:"+name)
		}
		if name := normalizeIdentity(c.minecraftUsername); name != "" {
			keys = append(keys, "m:"+name)
		}
		for _, key := range keys {
			if owner, ok := keyOwner[key]; ok {
				union(owner, c.id)
			} else {
				keyOwner[key] = c.id
			}
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("error iterating linked applications: %w", err)
	}

	groups := make(map[int][]*linkedCandidate)
	for id, c := range candidates {
		root := find(id)
		groups[root] = append(groups[root], c)
	}

	for _, app := range applications {
		root, ok := parent[app.ID]
		if !ok {
			continue
		}
		root = find(root)
		group := groups[root]
		if len(group) <= 1 {
			continue
		}
		linked := make([]*linkedCandidate, 0, len(group)-1)
		for _, c := range group {
			if c.id != app.ID {
				linked = append(linked, c)
			}
		}
		sort.Slice(linked, func(i, j int) bool { return linked[i].id < linked[j].id })
		result := make([]models.LinkedApplication, 0, len(linked))
		for _, c := range linked {
			result = append(result, models.LinkedApplication{
				ID:                c.id,
				DiscordUsername:   c.discordUsername,
				MinecraftUsername: c.minecraftUsername,
				SubmissionDate:    c.submissionDate,
				IsReviewed:        c.isReviewed,
				AcceptanceStatus:  c.acceptanceStatus,
			})
		}
		app.LinkedApplications = result
	}

	return nil
}

// CountApplicationsByMinecraftUsername returns how many applications exist for
// the given Minecraft username (case-insensitive, trimmed).
func (s *SQLiteStore) CountApplicationsByMinecraftUsername(username string) (int, error) {
	name := normalizeIdentity(username)
	if name == "" {
		return 0, nil
	}
	var count int
	if err := s.db.QueryRow(
		`SELECT COUNT(*) FROM applications WHERE lower(trim(minecraft_username)) = ?`, name,
	).Scan(&count); err != nil {
		return 0, fmt.Errorf("error counting applications by minecraft username: %w", err)
	}
	return count, nil
}
