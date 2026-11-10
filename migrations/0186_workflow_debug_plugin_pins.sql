-- Debug compilation seals the same immutable provider resolutions as release
-- compilation, without publishing a release or changing installation grants.
ALTER TABLE workflow_debug_runtime_revisions
  ADD COLUMN candidate_id text REFERENCES workflow_candidates (id) ON DELETE RESTRICT,
  ADD COLUMN plugin_resolution_digests jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD CONSTRAINT workflow_debug_plugin_pins_array
    CHECK (jsonb_typeof(plugin_resolution_digests) = 'array'),
  ADD CONSTRAINT workflow_debug_plugin_pins_candidate
    CHECK (candidate_id IS NOT NULL OR plugin_resolution_digests = '[]'::jsonb);
