-- 0149 (R07): seal the installed content identity beside the import digest.
--
-- `digest` remains the manifest identity the dependency lock pins; the new
-- `content_digest` column carries the immutable tree digest addressing the
-- package's bytes in the harness package store, written at the moment
-- content is installed. Content location uses this full identity — under one
-- (name, version) the pinned digest's directory is the only acceptable one.

ALTER TABLE plugin_packages ADD COLUMN content_digest text;
