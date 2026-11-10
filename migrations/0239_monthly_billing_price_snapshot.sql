-- A receipt uses the price authorized before dispatch, even after catalog edits.
ALTER TABLE monthly_quota_reservations
  ADD COLUMN pricing_snapshot jsonb,
  ADD COLUMN model_catalog_id text;
