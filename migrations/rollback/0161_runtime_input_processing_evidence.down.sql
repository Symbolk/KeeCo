-- 0161 corrects an unsafe semantic promotion, not just physical columns.
-- Keep proof and legacy audit columns: dropping them lets an old binary
-- reinterpret delivered_at as completion and loses the only migration audit.
-- Restore a verified pre-upgrade backup or apply a reviewed forward repair;
-- never synthesize processed_at from legacy_processed_at/delivered_at.
DO $$ BEGIN
  RAISE EXCEPTION '0161 has no automatic semantic rollback; keep input processing evidence and use a reviewed forward repair or verified backup';
END $$;
