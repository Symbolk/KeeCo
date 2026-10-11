-- cost_micros remains the compatibility/display projection. The decimal
-- amount is authoritative for imported charges and subsequent settlement.
ALTER TABLE usage_events ADD COLUMN cost_decimal numeric(38,12);
ALTER TABLE usage_events ADD COLUMN usage_detail jsonb NOT NULL DEFAULT '{}';
UPDATE usage_events SET cost_decimal=COALESCE(legacy_cost,cost_micros::numeric/1000000)
  WHERE legacy_cost IS NOT NULL OR cost_micros IS NOT NULL;
