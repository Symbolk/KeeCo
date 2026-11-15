-- Withdraw both shipped HTTP listings. Keep versions, installations and their references.
UPDATE application_versions SET revoked_at=to_char(current_timestamp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  WHERE revoked_at IS NULL AND app_id IN
  (SELECT id FROM applications WHERE app_key='keeco.http-service');
UPDATE application_heads SET version_id=NULL, revision=revision+1
  WHERE version_id IS NOT NULL AND app_id IN
  (SELECT id FROM applications WHERE app_key='keeco.http-service');
UPDATE store_versions SET revoked_at=to_char(current_timestamp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  WHERE revoked_at IS NULL AND item_id IN
  (SELECT item_id FROM store_source_items WHERE source_identity='keeco.native-descriptions' AND source_key='http-service');
UPDATE store_item_heads SET version_id=NULL, revision=revision+1
  WHERE version_id IS NOT NULL AND item_id IN
  (SELECT item_id FROM store_source_items WHERE source_identity='keeco.native-descriptions' AND source_key='http-service');
