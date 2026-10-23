-- Optional display metadata preserves legacy names and immutable revision digests.
ALTER TABLE skills ADD COLUMN localization jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE models ADD COLUMN localization jsonb NOT NULL DEFAULT '{}'::jsonb;
