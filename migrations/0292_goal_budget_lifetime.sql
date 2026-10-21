-- A task budget never replenishes solely because wall time passes.
-- Existing provider windows and their expiry values are unchanged.
ALTER TABLE resource_budget_reservations ALTER COLUMN window_ms DROP NOT NULL;
ALTER TABLE resource_budget_reservations ALTER COLUMN expires_at DROP NOT NULL;
