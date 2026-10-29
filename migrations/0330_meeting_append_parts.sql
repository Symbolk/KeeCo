-- Preserve existing transcript positions and revision references atomically.
CREATE TABLE session_meeting_sources (
  session_id text NOT NULL REFERENCES session_meetings(session_id) ON DELETE CASCADE,
  position integer NOT NULL CHECK(position > 0),
  body jsonb NOT NULL,
  PRIMARY KEY(session_id, position)
);
CREATE TABLE session_meeting_revisions (
  session_id text NOT NULL REFERENCES session_meetings(session_id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK(revision > 0),
  body jsonb NOT NULL,
  PRIMARY KEY(session_id, revision)
);
INSERT INTO session_meeting_sources
SELECT m.session_id,(part->>'position')::integer,part
FROM session_meetings m, jsonb_array_elements(COALESCE(m.body->'sources','[]'::jsonb)) part;
INSERT INTO session_meeting_revisions
SELECT m.session_id,(part->>'revision')::integer,part
FROM session_meetings m, jsonb_array_elements(COALESCE(m.body->'revisions','[]'::jsonb)) part;
UPDATE session_meetings SET body=body || '{"sources":[],"revisions":[]}'::jsonb;
