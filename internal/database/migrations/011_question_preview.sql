-- Per-question flag controlling whether the answer is shown in the admin
-- application preview row. Unchecked questions remain visible in the
-- collapsible application information.
ALTER TABLE application_questions ADD COLUMN show_in_preview BOOLEAN NOT NULL DEFAULT 1;
