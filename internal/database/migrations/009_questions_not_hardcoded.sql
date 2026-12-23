-- Default questions are no longer seeded: remove them from databases that
-- were created without any applications.
DELETE FROM application_questions WHERE NOT EXISTS (SELECT 1 FROM applications);

-- Every question is now a regular, editable application question.
UPDATE application_questions SET builtin = FALSE;

-- Backfill answers for existing applications from the legacy fixed columns so
-- the dynamic admin views can read everything from application_answers.
INSERT OR IGNORE INTO application_answers (application_id, question_key, value)
SELECT a.id, 'discordUsername', a.discord_username
FROM applications a
WHERE a.discord_username <> ''
  AND EXISTS (SELECT 1 FROM application_questions q WHERE q.key = 'discordUsername');

INSERT OR IGNORE INTO application_answers (application_id, question_key, value)
SELECT a.id, 'minecraftUsername', a.minecraft_username
FROM applications a
WHERE a.minecraft_username <> ''
  AND EXISTS (SELECT 1 FROM application_questions q WHERE q.key = 'minecraftUsername');

INSERT OR IGNORE INTO application_answers (application_id, question_key, value)
SELECT a.id, 'age', CAST(a.age AS TEXT)
FROM applications a
WHERE a.age > 0
  AND EXISTS (SELECT 1 FROM application_questions q WHERE q.key = 'age');

INSERT OR IGNORE INTO application_answers (application_id, question_key, value)
SELECT a.id, 'favoriteAboutMinecraft', a.favorite_about_minecraft
FROM applications a
WHERE a.favorite_about_minecraft <> ''
  AND EXISTS (SELECT 1 FROM application_questions q WHERE q.key = 'favoriteAboutMinecraft');

INSERT OR IGNORE INTO application_answers (application_id, question_key, value)
SELECT a.id, 'understandingOfSMP', a.understanding_of_smp
FROM applications a
WHERE a.understanding_of_smp <> ''
  AND EXISTS (SELECT 1 FROM application_questions q WHERE q.key = 'understandingOfSMP');

INSERT OR IGNORE INTO application_answers (application_id, question_key, value)
SELECT a.id, 'joinedDiscord', CASE WHEN a.joined_discord THEN 'true' ELSE 'false' END
FROM applications a
WHERE EXISTS (SELECT 1 FROM application_questions q WHERE q.key = 'joinedDiscord');
