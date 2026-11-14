-- NULL retains the original template library and its existing revision references.
ALTER TABLE office_templates ADD COLUMN project_id text;
