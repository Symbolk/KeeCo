-- Preserve failed/canceled execution evidence instead of reporting processing success.
ALTER TABLE session_inputs DROP CONSTRAINT session_inputs_status_check;
ALTER TABLE session_inputs ADD CONSTRAINT session_inputs_status_check CHECK (
  status IN ('accepted','queued','attached','runtime_received','applied','processed',
             'failed','canceled','rejected','withdrawn','blocked')
);
