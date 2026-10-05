-- A first answer also binds its follow-up preference. Old answered questions
-- are evidence only: no migration may schedule their historical answers.
ALTER TABLE session_questions
  ADD COLUMN follow_up_requested boolean NOT NULL DEFAULT false,
  ADD COLUMN answer_effects_pending boolean NOT NULL DEFAULT false,
  ADD COLUMN answer_recovery_after timestamptz;

ALTER TABLE session_questions ADD CONSTRAINT question_answer_recovery_state
  CHECK (NOT answer_effects_pending OR status='answered');
CREATE INDEX session_question_answer_recovery_idx
  ON session_questions (answer_recovery_after, tenant_id, session_id)
  WHERE answer_effects_pending;
