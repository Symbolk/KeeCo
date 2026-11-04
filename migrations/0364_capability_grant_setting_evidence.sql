-- Bind each committed grant revision to the exact original setting event.
-- Historical grants remain unproven; timestamps must not invent this relation.
ALTER TABLE capability_authorizations
  ADD COLUMN setting_event_id text REFERENCES account_capability_setting_events(id) ON DELETE SET NULL;
ALTER TABLE capability_authorization_events
  ADD COLUMN setting_event_id text REFERENCES account_capability_setting_events(id) ON DELETE SET NULL;
