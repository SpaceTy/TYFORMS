CREATE TABLE applications_new (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	discord_username TEXT NOT NULL,
	minecraft_username TEXT NOT NULL,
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

INSERT INTO applications_new (
	id, discord_username, minecraft_username, age, favorite_about_minecraft,
	understanding_of_smp, joined_discord, submission_date, is_reviewed,
	reviewed_at, review_notes, acceptance_status
)
SELECT
	id, discord_username, minecraft_username, age, favorite_about_minecraft,
	understanding_of_smp, joined_discord, submission_date, is_reviewed,
	reviewed_at, review_notes, acceptance_status
FROM applications;

DROP TABLE applications;
ALTER TABLE applications_new RENAME TO applications;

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
