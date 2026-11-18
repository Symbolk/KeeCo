-- Catalog IDs stay upstream UUIDs. Public packages retain their canonical HTTPS
-- URL and entry path as an external reference. Local skills and receipts keep their UUIDs.
ALTER TABLE skill_hub_acquisitions DROP CONSTRAINT skill_hub_acquisitions_remote_asset_id_check;
ALTER TABLE skill_hub_acquisitions ADD CONSTRAINT skill_hub_acquisitions_remote_asset_id_check CHECK (
  (source_key = 'public.https' AND remote_asset_id LIKE 'https://%#%' AND octet_length(remote_asset_id) <= 1536) OR
  (source_key <> 'public.https' AND remote_asset_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
);
