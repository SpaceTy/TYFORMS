CREATE TABLE IF NOT EXISTS application_questions (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	key TEXT NOT NULL UNIQUE,
	label TEXT NOT NULL,
	type TEXT NOT NULL DEFAULT 'text',
	required BOOLEAN NOT NULL DEFAULT TRUE,
	position INTEGER NOT NULL DEFAULT 0,
	enabled BOOLEAN NOT NULL DEFAULT TRUE,
	builtin BOOLEAN NOT NULL DEFAULT FALSE,
	created_at DATETIME NOT NULL,
	updated_at DATETIME NOT NULL
);

CREATE TABLE IF NOT EXISTS application_answers (
	application_id INTEGER NOT NULL,
	question_key TEXT NOT NULL,
	value TEXT NOT NULL DEFAULT '',
	PRIMARY KEY (application_id, question_key)
);
CREATE INDEX IF NOT EXISTS idx_application_answers_app ON application_answers(application_id);

INSERT OR IGNORE INTO application_questions (key, label, type, required, position, enabled, builtin, created_at, updated_at) VALUES
('discordUsername', 'What is your discord username?', 'text', 1, 0, 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
('minecraftUsername', 'What is your minecraft username?', 'text', 1, 1, 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
('age', 'How old are you?', 'number', 1, 2, 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
('favoriteAboutMinecraft', 'What do you like most about Minecraft?', 'text', 1, 3, 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
('understandingOfSMP', 'How do you understand the concept of a private vanilla SMP?', 'text', 1, 4, 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
('joinedDiscord', 'Have you joined the discord server? (REQUIRED) link in description of form.', 'boolean', 1, 5, 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
