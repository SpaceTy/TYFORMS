INSERT OR IGNORE INTO application_questions (key, label, type, required, position, enabled, builtin, created_at, updated_at)
VALUES (
	'timezone',
	'What is your timezone?',
	'timezone',
	1,
	COALESCE((SELECT MAX(position) + 1 FROM application_questions), 0),
	1,
	0,
	CURRENT_TIMESTAMP,
	CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO application_questions (key, label, type, required, position, enabled, builtin, created_at, updated_at)
VALUES (
	'interviewHours',
	'What hours of the day (in your timezone) are you most likely available for an interview?',
	'hours',
	1,
	COALESCE((SELECT MAX(position) + 1 FROM application_questions), 0),
	1,
	0,
	CURRENT_TIMESTAMP,
	CURRENT_TIMESTAMP
);
