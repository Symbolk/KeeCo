-- Native Agent artifacts are bounded canonical declaration bytes, not OCI
-- images. Existing external artifact records and digests are unchanged.
ALTER TABLE agent_artifact_revisions
  DROP CONSTRAINT agent_artifact_revisions_source_kind_check,
  DROP CONSTRAINT agent_artifact_revisions_check1,
  ADD COLUMN native_bundle text,
  ADD CONSTRAINT agent_artifact_source_kind CHECK (source_kind IN ('native', 'git', 'oci')),
  ADD CONSTRAINT agent_artifact_source_revision CHECK (
    (source_kind = 'git' AND source_revision ~ '^([0-9a-f]{40}|[0-9a-f]{64})$') OR
    (source_kind IN ('native', 'oci') AND source_revision ~ '^sha256:[0-9a-f]{64}$')
  ),
  ADD CONSTRAINT agent_artifact_native_bytes CHECK (
    (source_kind = 'native' AND native_bundle IS NOT NULL AND octet_length(native_bundle) BETWEEN 2 AND 2097152) OR
    (source_kind <> 'native' AND native_bundle IS NULL)
  );
