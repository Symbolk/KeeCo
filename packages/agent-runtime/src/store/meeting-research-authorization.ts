import {
  meetingResearchBasisSchema,
  meetingResearchCurrent,
  type SessionMeeting
} from '@keeco/contracts';

/** The meeting owner stores the source fence; execution only checks its current facts. */
export async function authorizeMeetingResearch(
  query: (sql: string, values: (string | number)[]) => Promise<Record<string, unknown>[]>,
  sessionId: string,
  inputSeq: number,
  taskMode: string | undefined
): Promise<boolean> {
  const input = (
    await query(
      `SELECT actor_type,actor_id,CAST(authority_ceiling -> 'meetingResearch' AS text) AS research_stamp
       FROM session_inputs WHERE session_id=? AND input_seq=?`,
      [sessionId, inputSeq]
    )
  )[0];
  if (!input) return true; // Ordinary Session authorization handles missing input evidence.
  const lane = input['actor_type'] === 'service' && input['actor_id'] === 'meeting-research';
  const stamp = input['research_stamp'];
  if (!lane) return stamp == null;
  if (typeof stamp !== 'string' || taskMode !== 'ask') return false;
  const basis = meetingResearchBasisSchema.safeParse(JSON.parse(stamp));
  if (!basis.success) return false;
  const row = (await query('SELECT * FROM session_meetings WHERE session_id=?', [sessionId]))[0];
  if (!row) return false;
  const meeting = (
    typeof row['body'] === 'string' ? JSON.parse(row['body']) : row['body']
  ) as SessionMeeting;
  const count = (
    await query('SELECT count(*) AS source_count FROM session_meeting_sources WHERE session_id=?', [
      sessionId
    ])
  )[0];
  return meetingResearchCurrent(
    basis.data,
    String('ownerId' in basis.data ? row['owner_id'] : row['account_id']),
    meeting,
    Number(count?.['source_count'] ?? 0)
  );
}
