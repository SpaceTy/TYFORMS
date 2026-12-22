CREATE TABLE IF NOT EXISTS applications (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	discord_username TEXT NOT NULL,
	minecraft_username TEXT NOT NULL UNIQUE,
	age INTEGER NOT NULL,
	favorite_about_minecraft TEXT NOT NULL,
	understanding_of_smp TEXT NOT NULL,
	joined_discord BOOLEAN NOT NULL,
	submission_date DATETIME NOT NULL,
	is_reviewed BOOLEAN NOT NULL DEFAULT FALSE,
	reviewed_at DATETIME,
	review_notes TEXT,
	acceptance_status TEXT NOT NULL DEFAULT 'pending'
);

CREATE TABLE IF NOT EXISTS admins (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	username TEXT NOT NULL UNIQUE,
	password_hash TEXT NOT NULL,
	created_at DATETIME NOT NULL,
	is_active BOOLEAN NOT NULL DEFAULT TRUE,
	can_manage_admins BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS admin_sessions (
	token TEXT PRIMARY KEY,
	admin_id INTEGER NOT NULL,
	kind TEXT NOT NULL DEFAULT 'access',
	created_at DATETIME NOT NULL,
	expires_at DATETIME NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin ON admin_sessions(admin_id);

CREATE TABLE IF NOT EXISTS change_log (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	application_id INTEGER NOT NULL,
	parent_id INTEGER,
	root_id INTEGER,
	admin_id INTEGER,
	admin_username TEXT NOT NULL,
	action TEXT NOT NULL,
	changes TEXT NOT NULL,
	created_at DATETIME NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_change_log_application ON change_log(application_id);
CREATE INDEX IF NOT EXISTS idx_change_log_root ON change_log(root_id);

CREATE TABLE IF NOT EXISTS discord_application_sessions (
	discord_user_id TEXT PRIMARY KEY,
	discord_username TEXT NOT NULL,
	step INTEGER NOT NULL DEFAULT 0,
	minecraft_username TEXT NOT NULL DEFAULT '',
	age INTEGER NOT NULL DEFAULT 0,
	favorite_about_minecraft TEXT NOT NULL DEFAULT '',
	understanding_of_smp TEXT NOT NULL DEFAULT '',
	joined_discord BOOLEAN NOT NULL DEFAULT FALSE,
	updated_at DATETIME NOT NULL
);

CREATE TABLE IF NOT EXISTS discord_applications (
	discord_user_id TEXT PRIMARY KEY,
	application_id INTEGER NOT NULL,
	created_at DATETIME NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS applications_fts USING fts5(
	discord_username,
	minecraft_username,
	favorite_about_minecraft,
	understanding_of_smp,
	id,
	content='applications',
	content_rowid='id',
	tokenize='trigram'
);

CREATE TRIGGER IF NOT EXISTS applications_fts_ai AFTER INSERT ON applications BEGIN
	INSERT INTO applications_fts(rowid, discord_username, minecraft_username, favorite_about_minecraft, understanding_of_smp, id)
	VALUES (new.id, new.discord_username, new.minecraft_username, new.favorite_about_minecraft, new.understanding_of_smp, new.id);
END;

CREATE TRIGGER IF NOT EXISTS applications_fts_ad AFTER DELETE ON applications BEGIN
	INSERT INTO applications_fts(applications_fts, rowid, discord_username, minecraft_username, favorite_about_minecraft, understanding_of_smp, id)
	VALUES ('delete', old.id, old.discord_username, old.minecraft_username, old.favorite_about_minecraft, old.understanding_of_smp, old.id);
END;

CREATE TRIGGER IF NOT EXISTS applications_fts_au AFTER UPDATE ON applications BEGIN
	INSERT INTO applications_fts(applications_fts, rowid, discord_username, minecraft_username, favorite_about_minecraft, understanding_of_smp, id)
	VALUES ('delete', old.id, old.discord_username, old.minecraft_username, old.favorite_about_minecraft, old.understanding_of_smp, old.id);
	INSERT INTO applications_fts(rowid, discord_username, minecraft_username, favorite_about_minecraft, understanding_of_smp, id)
	VALUES (new.id, new.discord_username, new.minecraft_username, new.favorite_about_minecraft, new.understanding_of_smp, new.id);
END;

INSERT INTO applications_fts(applications_fts) VALUES('rebuild');
