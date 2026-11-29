-- Goals approved under the retired companion policy must not keep running.
-- session_goals has no reason column; authorization keeps companionPolicy as the record.
-- Active versus paused is not retained, so the matching rollback cannot restore it.
UPDATE session_goals
SET status = 'stopped',
    next_wake = NULL,
    attention = NULL,
    revision = revision + 1,
    updated_at = now()
WHERE status IN ('active', 'paused')
  AND jsonb_typeof("authorization" -> 'companionPolicy') IS NOT NULL
  AND jsonb_typeof("authorization" -> 'companionPolicy') <> 'null';
