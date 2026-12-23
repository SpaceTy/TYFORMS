-- Number questions can use a slider subtype with a configured range.
ALTER TABLE application_questions ADD COLUMN subtype TEXT NOT NULL DEFAULT '';
ALTER TABLE application_questions ADD COLUMN range_min REAL;
ALTER TABLE application_questions ADD COLUMN range_max REAL;
ALTER TABLE application_questions ADD COLUMN range_step REAL;
