-- Freeze a sealed source's digest before importing context or creating its goal.
-- A pre-upgrade partial activation is recognizable by its context draft or goal.
ALTER TABLE companion_goal_migrations DROP CONSTRAINT companion_goal_migrations_state_check;
ALTER TABLE companion_goal_migrations ADD CHECK (state IN ('prepared','activating','active'));
UPDATE companion_goal_migrations m SET state='activating'
WHERE m.state='prepared' AND (
  m.context_token IS NOT NULL OR EXISTS (
    SELECT 1 FROM session_goals g WHERE g.id=m.goal_id AND g.session_id=m.session_id AND g.tenant_id=m.tenant_id
  )
);
