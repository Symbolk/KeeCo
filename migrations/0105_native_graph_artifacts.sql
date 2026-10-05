-- Keep historical native declarations bounded at 2 MiB. Graph bundles include
-- the bounded source, static plan and reports; only their explicit builder
-- version receives the larger byte budget. No existing artifact is rewritten.
ALTER TABLE agent_artifact_revisions
  DROP CONSTRAINT agent_artifact_native_bytes,
  ADD CONSTRAINT agent_artifact_native_bytes CHECK (
    (source_kind = 'native' AND native_bundle IS NOT NULL AND
      octet_length(native_bundle) BETWEEN 2 AND
        CASE WHEN builder_identity = 'keeco-native-graph/v1' THEN 12582912 ELSE 2097152 END) OR
    (source_kind <> 'native' AND native_bundle IS NULL)
  );
