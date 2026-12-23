-- Restore the hardcoded Minecraft and Discord username questions. They are
-- always present, enabled, required, and fixed to short text answers.
INSERT OR IGNORE INTO application_questions (key, label, type, required, position, enabled, builtin, created_at, updated_at) VALUES
('discordUsername', 'What is your discord username?', 'text', 1, 0, 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
('minecraftUsername', 'What is your minecraft username?', 'text', 1, 1, 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

UPDATE application_questions
SET label = CASE key
		WHEN 'discordUsername' THEN 'What is your discord username?'
		WHEN 'minecraftUsername' THEN 'What is your minecraft username?'
	END,
	type = 'text',
	required = TRUE,
	enabled = TRUE,
	builtin = TRUE,
	updated_at = CURRENT_TIMESTAMP
WHERE key IN ('discordUsername', 'minecraftUsername');
