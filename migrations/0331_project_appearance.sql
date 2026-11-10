-- Optional presentation metadata; existing projects retain their default folder icon.
ALTER TABLE projects ADD COLUMN appearance jsonb
  CHECK (appearance IS NULL OR jsonb_typeof(appearance) = 'object');
