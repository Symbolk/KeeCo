-- Older receipts have no attested destination. Only an authenticated activation may bind them.
ALTER TABLE companion_goal_migrations ADD COLUMN worker_authority text;
