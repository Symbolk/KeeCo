-- Provider message IDs are needed to update the original card after delivery.
ALTER TABLE channel_outbound_messages
  ADD COLUMN IF NOT EXISTS provider_message_ids jsonb NOT NULL DEFAULT '[]'::jsonb
  CHECK (jsonb_typeof(provider_message_ids) = 'array');
