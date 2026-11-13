-- Existing documents keep their editing behavior. New explicitly selected Word
-- content templates carry the host-owned preservation policy and field labels.
ALTER TABLE office_template_uses ADD COLUMN editing_contract text;
