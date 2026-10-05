-- Neutral Session item identity; provider role="assistant" is unrelated.
-- Projection rows are rebuildable, but existing versions remain readable.
UPDATE session_items SET kind='agent_message' WHERE kind='assistant_message';
