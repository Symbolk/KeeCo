UPDATE session_meetings m SET body=m.body || jsonb_build_object(
  'sources',COALESCE((SELECT jsonb_agg(s.body ORDER BY s.position) FROM session_meeting_sources s WHERE s.session_id=m.session_id),'[]'::jsonb),
  'revisions',COALESCE((SELECT jsonb_agg(r.body ORDER BY r.revision) FROM session_meeting_revisions r WHERE r.session_id=m.session_id),'[]'::jsonb)
);
DROP TABLE session_meeting_revisions;
DROP TABLE session_meeting_sources;
