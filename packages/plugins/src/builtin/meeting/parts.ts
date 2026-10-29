import type { SessionMeeting } from '@keeco/contracts';

/** Existing transcript positions and revision numbers remain the evidence references. */
export function splitMeetingParts(
  record: SessionMeeting,
  sourceCount: number,
  revision: number,
  currentRevision = revision
) {
  if (record.sources.length < sourceCount || record.revision < currentRevision)
    throw new Error('meeting_snapshot_stale');
  const sources = record.sources.slice(sourceCount);
  if (sources.some((source, index) => source.position !== sourceCount + index + 1))
    throw new Error('meeting_transcript_position_invalid');
  const revisions = (record.revisions ?? []).filter((item) => item.revision > revision);
  // Historical meetings can predate revision archiving. Preserve those gaps;
  // never fabricate missing snapshots or restart their revision numbering.
  if (
    revisions.some(
      (item, index) =>
        !Number.isSafeInteger(item.revision) ||
        item.revision <= (revisions[index - 1]?.revision ?? revision) ||
        item.revision > record.revision
    )
  )
    throw new Error('meeting_revision_position_invalid');
  return { body: { ...record, sources: [], revisions: [] }, sources, revisions };
}

/** One atomic migration: either every legacy part is preserved or nothing changes. */
export const meetingPartsSqliteMigration = [
  {
    sql: `CREATE TABLE session_meeting_sources (
    session_id TEXT NOT NULL REFERENCES session_meetings(session_id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK(position > 0), body TEXT NOT NULL,
    PRIMARY KEY(session_id, position))`
  },
  {
    sql: `CREATE TABLE session_meeting_revisions (
    session_id TEXT NOT NULL REFERENCES session_meetings(session_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK(revision > 0), body TEXT NOT NULL,
    PRIMARY KEY(session_id, revision))`
  },
  {
    sql: `INSERT INTO session_meeting_sources SELECT m.session_id,json_extract(part.value,'$.position'),part.value
    FROM session_meetings m,json_each(m.body,'$.sources') part`
  },
  {
    sql: `INSERT INTO session_meeting_revisions SELECT m.session_id,json_extract(part.value,'$.revision'),part.value
    FROM session_meetings m,json_each(m.body,'$.revisions') part`
  },
  {
    sql: `UPDATE session_meetings SET body=json_set(body,'$.sources',json('[]'),'$.revisions',json('[]'))`
  }
];
