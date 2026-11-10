-- Historical manifests keep unknown provenance; never widen a later reader.
ALTER TABLE session_delivery_manifests ADD COLUMN source_input_seq bigint
  CHECK (source_input_seq IS NULL OR source_input_seq > 0);
