import type { SqliteDriverPort } from '@keeco/storage/driver';
import type { SqliteStatement } from '@keeco/storage';
import { isMeetingTool, meetingTools } from './tool-contract.js';
import type { RunRecord } from '@keeco/agent-runtime';
import {
  meetingOrganizationRequestSchema,
  meetingResearchBasisSchema,
  meetingResearchCurrent,
  type SessionMeeting
} from '@keeco/contracts';
import { jsonDomainDeepEqual } from '@keeco/contracts/json-domain';

/** Additional evidence for the original meeting service lane. Never substitutes Run/Session revalidation. */
export async function meetingApplicationLaneGuards(
  db: Pick<SqliteDriverPort, 'query'>,
  run: RunRecord,
  capability: string
): Promise<SqliteStatement[] | null> {
  if (!isMeetingTool(capability)) return null;
  const principal = run.input.principal,
    context = run.input.sessionContext;
  if (
    principal?.source !== 'automation' ||
    principal.subject.kind !== 'user' ||
    !principal.localOwnerAuthentication ||
    !context?.answeringInputSeq
  )
    return null;
  const input = (
    await db.query(
      'SELECT * FROM session_inputs WHERE tenant_id=? AND session_id=? AND input_seq=?',
      [run.tenantId, context.sessionId, context.answeringInputSeq]
    )
  ).rows[0];
  if (
    !input ||
    input.actor_type !== 'service' ||
    !['accepted', 'queued', 'attached', 'runtime_received', 'applied'].includes(
      String(input.status)
    ) ||
    run.idempotencyKey !== `session-input:${input.id}`
  )
    return null;
  const organizer = input.actor_id === 'meeting-organizer',
    research = input.actor_id === 'meeting-research';
  if (
    (!organizer && !research) ||
    context.executionOptions?.taskMode !== (organizer ? 'execute' : 'ask') ||
    (research && capability === meetingTools.update)
  )
    return null;
  let ceiling: Record<string, unknown>, meeting: SessionMeeting, content: unknown;
  const row = (
    await db.query('SELECT owner_id,body FROM session_meetings WHERE session_id=?', [
      context.sessionId
    ])
  ).rows[0];
  if (!row || row.owner_id !== principal.localOwnerAuthentication.ownerId) return null;
  try {
    ceiling = JSON.parse(String(input.authority_ceiling));
    meeting = JSON.parse(String(row.body));
    content = JSON.parse(String(input.content));
  } catch {
    return null;
  }
  if (
    !ceiling ||
    !jsonDomainDeepEqual(ceiling.localOwnerAuthentication, principal.localOwnerAuthentication) ||
    !jsonDomainDeepEqual(ceiling.onBehalfOf, {
      userId: principal.subject.id,
      source: 'automation'
    }) ||
    meeting.sessionId !== context.sessionId
  )
    return null;
  const task = organizer ? meeting.task : meeting.research?.task;
  if (!task || (task.inputId !== undefined && task.inputId !== input.id)) return null;
  const guards: SqliteStatement[] = [];
  if (organizer) {
    const request = meetingOrganizationRequestSchema.safeParse(content);
    if (
      !request.success ||
      !jsonDomainDeepEqual(request.data, meeting.task?.request) ||
      request.data.meetingId !== meeting.id ||
      request.data.sessionId !== context.sessionId ||
      !('ownerId' in request.data.requestedBy) ||
      request.data.requestedBy.ownerId !== row.owner_id ||
      request.data.requestedBy.userId !== principal.subject.id
    )
      return null;
  } else {
    const parsed = meetingResearchBasisSchema.safeParse(ceiling.meetingResearch);
    if (!parsed.success) return null;
    let basis = parsed.data;
    if ('accountId' in basis) {
      const alias = {
        sql: 'SELECT account_id FROM host_owner_legacy_accounts WHERE owner_id=? AND account_id=?',
        params: [String(row.owner_id), basis.accountId],
        expectRows: 1
      };
      if (!(await db.query(alias.sql, alias.params)).rows.length) return null;
      guards.push(alias);
      const { meetingId, revision, through, epoch } = basis;
      basis = { ownerId: String(row.owner_id), meetingId, revision, through, epoch };
    }
    const count = (
      await db.query('SELECT count(*) AS count FROM session_meeting_sources WHERE session_id=?', [
        context.sessionId
      ])
    ).rows[0]?.count;
    if (
      !jsonDomainDeepEqual(basis, meeting.research?.task?.basis) ||
      !meetingResearchCurrent(basis, String(row.owner_id), meeting, Number(count))
    )
      return null;
  }
  const submission = (
    await db.query(
      "SELECT input_id FROM session_submissions WHERE tenant_id=? AND actor_id=? AND submission_token=? AND status='accepted' AND session_id=? AND input_id=?",
      [
        run.tenantId,
        String(input.actor_id),
        task.submissionToken,
        context.sessionId,
        String(input.id)
      ]
    )
  ).rows[0];
  if (!submission) return null;
  const taskPath = organizer ? '$.task' : '$.research.task';
  guards.push(
    {
      sql: "SELECT 1 FROM session_inputs WHERE id=? AND tenant_id=? AND session_id=? AND input_seq=? AND actor_type='service' AND actor_id=? AND authority_ceiling=? AND content=? AND status IN ('accepted','queued','attached','runtime_received','applied')",
      params: [
        String(input.id),
        run.tenantId,
        context.sessionId,
        context.answeringInputSeq,
        String(input.actor_id),
        String(input.authority_ceiling),
        String(input.content)
      ],
      expectRows: 1
    },
    {
      sql: "SELECT 1 FROM session_submissions WHERE tenant_id=? AND actor_id=? AND submission_token=? AND status='accepted' AND session_id=? AND input_id=?",
      params: [
        run.tenantId,
        String(input.actor_id),
        task.submissionToken,
        context.sessionId,
        String(input.id)
      ],
      expectRows: 1
    },
    {
      sql: `SELECT 1 FROM session_meetings WHERE session_id=? AND owner_id=? AND json_extract(body,'$.id')=? AND json_extract(body,'${taskPath}.submissionToken')=? AND (json_extract(body,'${taskPath}.inputId') IS NULL OR json_extract(body,'${taskPath}.inputId')=?)`,
      params: [
        context.sessionId,
        String(row.owner_id),
        meeting.id,
        task.submissionToken,
        String(input.id)
      ],
      expectRows: 1
    }
  );
  if (organizer)
    guards.push({
      sql: "SELECT 1 FROM session_meetings WHERE session_id=? AND json_extract(body,'$.task.request')=?",
      params: [context.sessionId, JSON.stringify(meeting.task!.request)],
      expectRows: 1
    });
  else
    guards.push({
      sql: "SELECT 1 FROM session_meetings WHERE session_id=? AND json_extract(body,'$.research.enabled')=1 AND json_extract(body,'$.research.epoch')=? AND json_extract(body,'$.revision')=? AND json_extract(body,'$.finalized')=1 AND json_extract(body,'$.status')='ended' AND json_extract(body,'$.research.task.basis')=? AND json_extract(body,'$.processedThrough')=? AND (SELECT count(*) FROM session_meeting_sources WHERE session_id=?)=?",
      params: [
        context.sessionId,
        meeting.research!.epoch,
        meeting.revision,
        JSON.stringify(meeting.research!.task!.basis),
        meeting.research!.task!.basis.through,
        context.sessionId,
        meeting.research!.task!.basis.through
      ],
      expectRows: 1
    });
  return guards;
}
