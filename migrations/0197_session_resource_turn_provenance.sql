-- Turn identity never substitutes for the source visibility floor.
ALTER TABLE session_resource_links ADD COLUMN answering_input_seq bigint CHECK (answering_input_seq > 0);
ALTER TABLE session_surfaces ADD COLUMN answering_input_seq bigint CHECK (answering_input_seq > 0);
ALTER TABLE session_delivery_manifests ADD COLUMN answering_input_seq bigint CHECK (answering_input_seq > 0);
-- Historical rows deliberately remain unknown; do not infer a turn from the visibility floor.
