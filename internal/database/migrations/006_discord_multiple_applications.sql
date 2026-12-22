CREATE TABLE discord_applications_new (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	discord_user_id TEXT NOT NULL,
	application_id INTEGER NOT NULL,
	created_at DATETIME NOT NULL
);

INSERT INTO discord_applications_new (discord_user_id, application_id, created_at)
SELECT discord_user_id, application_id, created_at FROM discord_applications;

DROP TABLE discord_applications;
ALTER TABLE discord_applications_new RENAME TO discord_applications;
CREATE INDEX IF NOT EXISTS idx_discord_applications_user ON discord_applications(discord_user_id);
