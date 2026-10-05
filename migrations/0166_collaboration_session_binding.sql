-- 0166_collaboration_session_binding.sql
-- US08 collaboration re-root (runtime/UNIFIED-SESSION-CONTRACTS.md §6):
-- a collaboration no longer mints its own root identity — it binds to the
-- unified session that owns admission and execution facts. Joins stay joins
-- (协作加入不换会话): adding/accepting a participant on a bound collaboration
-- also mints the session membership with the minimal default scope, so both
-- authorities update together and the session identity never changes.
--
-- The pointer is deliberately one-directional and nullable: legacy
-- collaborations keep working unbound until they are re-rooted explicitly;
-- several work-item collaborations may share one session. Binding FACTS (who
-- bound, when, why) are session events appended by the service layer — this
-- column is only the authoritative pointer, never the story.

ALTER TABLE collaborations ADD COLUMN IF NOT EXISTS session_id text REFERENCES sessions (id);

CREATE INDEX IF NOT EXISTS collaborations_session_id_idx ON collaborations (session_id)
  WHERE session_id IS NOT NULL;
