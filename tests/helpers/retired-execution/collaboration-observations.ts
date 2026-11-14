import type { Pool, PoolClient } from 'pg';
import { createHash } from 'node:crypto';
import { COLLABORATION_OFFICE_CAPABILITY } from '../../../packages/execution-plane/src/collaboration-office.js';
import {
  CollaborationObservationError,
  type CollaborationReadActor,
  type CollaborationUsageView,
  type CollaborationObservations,
  type CollaborationActivity,
  type CollaborationActivityItem,
  type CollaborationObservedStep,
  type CollaborationRunObservation
} from './collaboration-legacy-vocabulary.js';

type Queryable = Pick<PoolClient, 'query'>;

import { nativeRuns } from './collaboration-native-links.js';

const authorized = `SELECT c.id,c.tenant_id,c.workspace_id FROM collaborations c
  WHERE c.id=$1 AND c.tenant_id=$2 AND EXISTS (
    SELECT 1 FROM collaboration_participants p WHERE p.collaboration_id=c.id
      AND p.principal_type='human' AND p.principal_id=$4 AND p.status='active')`;

function exactNumber(value: string | number): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0)
    throw new CollaborationObservationError('observation_number_overflow');
  return number;
}

/** Read integration only: borrowed pool, no execution decisions or lifecycle owner. */
interface OuterReference {
  id: string;
  collaboration_id: string;
  tenant_id: string;
}
interface CallRow {
  id: string;
  run_id: string;
  kind: 'model' | 'tool';
  agent_name: string;
  task_id: string;
  task_status: string;
  turn: string;
  sequence: string;
  status: string;
  capability_id: string;
  operation: string | null;
  request_document_id: string | null;
  request_format: string | null;
  request_base_version: string | null;
  request_base_digest: string | null;
  request_commands: string | null;
  request_commands_truncated: boolean;
  result_document_id: string | null;
  result_version: string | null;
  result_digest: string | null;
  result_format: string | null;
  result_cordis_plugin: string | null;
  result_cordis_loaded: string | null;
  result_cordis_release: string | null;
  error_code: string | null;
  created_at: Date;
  updated_at: Date;
  started_at: Date | null;
  attempt_count: number;
  model_call_id: string | null;
  model_call_status: string | null;
  model_attempt_count: number | null;
}
interface ActivityEvent {
  seq: string;
  occurred_at: Date;
  payload: {
    runId: string;
    activityId: string;
    epoch: number;
    revision: number;
    projectionDigest: string;
    scope: 'run' | 'step';
    stepId?: string;
    turn?: number;
    sequence?: number;
    activity: CollaborationActivity;
  };
}
interface ActivityWindow {
  epoch: number;
  floorActivityId: string | null;
  activityIds: string[];
}
const activityId = (callId: string) => `call:${callId}`;
const SAFE_ERROR_CODES = new Set([
  'invalid_request',
  'not_found',
  'version_conflict',
  'idempotency_conflict',
  'review_scope_denied',
  'unsupported_feature',
  'document_invalid',
  'target_missing',
  'permission_denied',
  'compute_unavailable',
  'unavailable',
  'timed_out',
  'external_unknown',
  'office_unavailable',
  'office_capability_invalid',
  'office_invocation_unsealed',
  'office_session_access_denied',
  // Pre-rename receipts keep the retired vocabulary (historical data only).
  'office_collaboration_access_denied',
  'office_operation_invalid',
  'office_arguments_invalid',
  'office_result_invalid'
]);
const OFFICE_CAPABILITIES = new Set([
  'plugin.keeco-office',
  COLLABORATION_OFFICE_CAPABILITY,
  // Pre-rename receipts keep the retired capability id (historical data only).
  'collaboration.office'
]);
const OFFICE_FORMATS = new Set(['docx', 'pptx', 'xlsx', 'pdf', 'markdown', 'text', 'code']);
const OFFICE_RECEIPT_LIMIT = 128;
const OFFICE_COMMAND_TYPES = new Set([
  'replaceText',
  'replaceAllText',
  'replaceTextRange',
  'setTextBody',
  'setNotes',
  'insertSlide',
  'duplicateSlide',
  'moveSlide',
  'deleteSlide',
  'insertImage',
  'insertChart',
  'setChartData',
  'setTransform',
  'setTableCell',
  'setElementStyle',
  'setParagraphProps',
  'insertTable',
  'applyTheme',
  'setThemeColors',
  'setThemeFonts',
  'setMasterBackground',
  'insertTextBox',
  'deleteElement',
  'insertParagraph',
  'deleteParagraph',
  'setPageLayout',
  'setParagraphStyle',
  'setRunStyle',
  'addSheet',
  'renameSheet',
  'deleteSheet',
  'setCellFormula',
  'setColumnWidth',
  'setRowHeight',
  'mergeCells',
  'unmergeCells',
  'setAutoFilter',
  'setRangeValues',
  'freezePanes',
  'patchSourceRange',
  'replaceSourceText'
]);

function safeIdentifier(value: string | null, maxLength = 128): string | null {
  return value && value.length <= maxLength && /^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/u.test(value)
    ? value
    : null;
}

function officeCommandTypes(call: CallRow): string | null {
  if (call.request_commands_truncated) return '内容超过展示上限';
  if (!call.request_commands) return null;
  try {
    const commands: unknown = JSON.parse(call.request_commands);
    if (!Array.isArray(commands) || commands.length < 1 || commands.length > 256)
      return '命令列表格式无效';
    const types = commands.map((command: unknown) =>
      typeof command === 'object' && command !== null && !Array.isArray(command)
        ? (command as Record<string, unknown>)['type']
        : null
    );
    if (types.some((type) => typeof type !== 'string' || !OFFICE_COMMAND_TYPES.has(type)))
      return '包含未识别命令';
    const summary = `${commands.length} 条：${types.join('、')}`;
    return [...summary].length <= 300 ? summary : `${commands.length} 条：类型列表过长`;
  } catch {
    return '命令列表格式无效';
  }
}

function callDetails(call: CallRow): NonNullable<CollaborationActivity['details']> {
  const operation = call.kind === 'tool' ? safeIdentifier(call.operation, 64) : null;
  const errorCode =
    call.error_code && SAFE_ERROR_CODES.has(call.error_code) ? call.error_code : null;
  const details: NonNullable<CollaborationActivity['details']> = [
    {
      label: call.kind === 'model' ? '模型调用证据' : '调用证据',
      items: [
        [
          { label: '调用 ID', text: safeIdentifier(call.id) ?? '不可显示' },
          { label: '能力', text: safeIdentifier(call.capability_id) ?? '不可显示' },
          ...(operation ? [{ label: '操作', text: operation }] : []),
          { label: '状态', text: call.status },
          { label: '尝试次数', text: String(call.attempt_count) },
          ...(errorCode ? [{ label: '错误码', text: errorCode }] : [])
        ]
      ]
    }
  ];
  if (
    call.kind === 'tool' &&
    (call.capability_id === COLLABORATION_OFFICE_CAPABILITY ||
      call.capability_id === 'collaboration.office')
  ) {
    const documentId = /^office-[0-9a-f]{40}$/u.test(call.request_document_id ?? '')
      ? call.request_document_id
      : null;
    const format =
      call.request_format && OFFICE_FORMATS.has(call.request_format) ? call.request_format : null;
    const baseVersion =
      call.request_base_version && /^[1-9][0-9]{0,14}$/u.test(call.request_base_version)
        ? call.request_base_version
        : null;
    const baseDigest =
      call.request_base_digest && /^(?:sha256:)?[0-9a-f]{64}$/u.test(call.request_base_digest)
        ? call.request_base_digest
        : null;
    const commands = officeCommandTypes(call);
    const summary = [
      ...(documentId ? [{ label: '目标文档', text: documentId }] : []),
      ...(format ? [{ label: '格式', text: format }] : []),
      ...(baseVersion ? [{ label: '基线版本', text: baseVersion }] : []),
      ...(baseDigest ? [{ label: '基线摘要', text: baseDigest }] : []),
      ...(commands ? [{ label: '命令类型', text: commands }] : [])
    ];
    if (summary.length) details.push({ label: '调用参数摘要', items: [summary] });
  }
  if (
    call.kind === 'tool' &&
    (call.capability_id === 'plugin.keeco-office' ||
      call.capability_id === COLLABORATION_OFFICE_CAPABILITY ||
      call.capability_id === 'collaboration.office') &&
    call.model_call_id &&
    call.model_call_status &&
    ['intended', 'dispatched', 'succeeded', 'failed', 'canceled', 'unknown'].includes(
      call.model_call_status
    ) &&
    call.model_attempt_count !== null
  ) {
    const modelCallId = safeIdentifier(call.model_call_id);
    if (modelCallId)
      details.push({
        label: '触发模型调用',
        items: [
          [
            { label: '调用 ID', text: modelCallId },
            { label: '状态', text: call.model_call_status },
            { label: '尝试次数', text: String(call.model_attempt_count) }
          ]
        ]
      });
  }
  if (
    call.kind === 'tool' &&
    (call.capability_id === 'plugin.keeco-office' ||
      call.capability_id === COLLABORATION_OFFICE_CAPABILITY ||
      call.capability_id === 'collaboration.office') &&
    call.status === 'succeeded'
  ) {
    const documentId = safeIdentifier(call.result_document_id);
    const version = call.result_version;
    const digest = call.result_digest;
    const format = call.result_format;
    const receipt = [
      ...(documentId ? [{ label: '文档 ID', text: documentId }] : []),
      ...(version && /^[1-9][0-9]{0,14}$/u.test(version) ? [{ label: '版本', text: version }] : []),
      ...(digest && /^(?:sha256:)?[0-9a-f]{64}$/u.test(digest)
        ? [{ label: '摘要', text: digest }]
        : []),
      ...(format && ['pptx', 'docx', 'xlsx', 'pdf', 'markdown', 'text', 'code'].includes(format)
        ? [{ label: '格式', text: format }]
        : [])
    ];
    if (receipt.length) details.push({ label: 'Document 回执', items: [receipt] });
  }
  if (
    call.kind === 'tool' &&
    (call.capability_id === COLLABORATION_OFFICE_CAPABILITY ||
      call.capability_id === 'collaboration.office') &&
    call.status === 'succeeded' &&
    call.result_cordis_plugin === 'keeco-office' &&
    call.result_cordis_loaded === 'true' &&
    call.result_cordis_release === 'confirmed'
  )
    details.push({
      label: 'Cordis 插件作用域',
      items: [
        [
          { label: '插件', text: 'keeco-office' },
          { label: '装载', text: '已完成' },
          { label: '释放', text: '已确认' }
        ]
      ]
    });
  return details;
}

export class PgCollaborationObservations implements CollaborationObservations {
  constructor(private readonly pool: Pool) {}

  async usage(
    actor: CollaborationReadActor,
    collaborationId: string
  ): Promise<CollaborationUsageView | null> {
    return this.rollup(this.pool, collaborationId, actor.tenantId, null, actor.userId, true, true);
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      try {
        const result = await work(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    } finally {
      client.release();
    }
  }

  private async outer(client: Queryable, runId: string): Promise<OuterReference | null> {
    return (
      (
        await client.query<OuterReference>(
          'SELECT id,collaboration_id,tenant_id FROM collaboration_runs WHERE id=$1',
          [runId]
        )
      ).rows[0] ?? null
    );
  }

  private async allowed(
    client: Queryable,
    actor: CollaborationReadActor,
    collaborationId: string
  ): Promise<boolean> {
    return (
      (
        await client.query(authorized.replaceAll('$4', '$3'), [
          collaborationId,
          actor.tenantId,
          actor.userId
        ])
      ).rows.length === 1
    );
  }

  private async latest(client: Queryable, run: OuterReference): Promise<ActivityEvent[]> {
    return (
      await client.query<ActivityEvent>(
        `SELECT DISTINCT ON (payload->>'activityId') seq,payload,occurred_at
      FROM collaboration_events WHERE collaboration_id=$1 AND payload->>'runId'=$2
        AND type='activity.upsert' ORDER BY payload->>'activityId',seq DESC`,
        [run.collaboration_id, run.id]
      )
    ).rows;
  }

  private async window(client: Queryable, run: OuterReference): Promise<ActivityWindow> {
    return (
      (
        await client.query<{ payload: { window: ActivityWindow } }>(
          `SELECT payload FROM collaboration_events WHERE collaboration_id=$1 AND payload->>'runId'=$2
        AND type='activity.window' ORDER BY seq DESC LIMIT 1`,
          [run.collaboration_id, run.id]
        )
      ).rows[0]?.payload.window ?? { epoch: 1, floorActivityId: null, activityIds: [] }
    );
  }

  /** Caller holds the same event lock used by PgCollaborationStore.emit. */
  private async emit(
    client: PoolClient,
    run: OuterReference,
    type: string,
    payload: object,
    now: Date
  ) {
    await client.query(
      `INSERT INTO collaboration_events(collaboration_id,seq,type,payload,occurred_at)
      VALUES($1,(SELECT COALESCE(MAX(seq),0)+1 FROM collaboration_events WHERE collaboration_id=$1),$2,$3::jsonb,$4)`,
      [run.collaboration_id, type, JSON.stringify({ runId: run.id, ...payload }), now]
    );
  }

  private async project(
    client: PoolClient,
    run: OuterReference,
    skipWhenBusy = false
  ): Promise<CallRow[]> {
    const lock = skipWhenBusy
      ? await client.query<{ locked: boolean }>(
          "SELECT pg_try_advisory_xact_lock(hashtextextended('collaboration-events:' || $1,0)) AS locked",
          [run.collaboration_id]
        )
      : null;
    if (!skipWhenBusy)
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('collaboration-events:' || $1,0))",
        [run.collaboration_id]
      );
    const calls = (
      await client.query<CallRow>(
        `WITH ${nativeRuns}
      SELECT c.id,c.run_id,c.kind,c.status,c.capability_id,c.created_at,c.updated_at,c.attempt_count,
        CASE WHEN r.binding->'agent' IS NULL OR r.binding->'agent'='null'::jsonb
          THEN 'KeeCo' ELSE '智能体' END AS agent_name,
        model_call.id AS model_call_id,model_call.status AS model_call_status,
        model_call.attempt_count AS model_attempt_count,
        c.input->>'operation' AS operation,
        CASE WHEN c.capability_id IN ('session.office','collaboration.office') THEN c.input->'arguments'->>'documentId' END AS request_document_id,
        CASE WHEN c.capability_id IN ('session.office','collaboration.office') THEN c.input->'arguments'->>'format' END AS request_format,
        CASE WHEN c.capability_id IN ('session.office','collaboration.office') THEN c.input->'arguments'->>'baseVersion' END AS request_base_version,
        CASE WHEN c.capability_id IN ('session.office','collaboration.office') THEN c.input->'arguments'->>'baseDigest' END AS request_base_digest,
        CASE WHEN c.capability_id IN ('session.office','collaboration.office') AND length(c.input->'arguments'->>'commands')<=8192
          THEN c.input->'arguments'->>'commands' END AS request_commands,
        CASE WHEN c.capability_id IN ('session.office','collaboration.office') THEN coalesce(length(c.input->'arguments'->>'commands')>8192,false)
          ELSE false END AS request_commands_truncated,
        c.result->>'documentId' AS result_document_id,
        c.result->>'version' AS result_version,c.result->>'digest' AS result_digest,
        c.result->>'format' AS result_format,
        c.result->'cordisScope'->>'plugin' AS result_cordis_plugin,
        c.result->'cordisScope'->>'loaded' AS result_cordis_loaded,
        c.result->'cordisScope'->>'release' AS result_cordis_release,
        c.error->>'code' AS error_code,
        c.task_id,CASE WHEN t.id IS NOT NULL THEN r.status ELSE NULL END AS task_status,
        COUNT(*) FILTER (WHERE c.kind='model') OVER (
          PARTITION BY c.task_id ORDER BY c.generation,c.created_at,c.id
          ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS turn,
        ROW_NUMBER() OVER (
          PARTITION BY c.task_id ORDER BY c.generation,c.created_at,c.id) AS sequence,
        (SELECT MIN(a.dispatched_at) FROM agent_attempts a WHERE a.call_id=c.id) AS started_at
      FROM native_runs n JOIN agent_calls c ON c.run_id=n.native_id
      JOIN agent_runs r ON r.id=n.native_id
      LEFT JOIN agent_tasks t ON t.id=c.task_id AND t.run_id=c.run_id
      LEFT JOIN LATERAL (
        SELECT m.id,m.status,m.attempt_count FROM agent_calls m
        WHERE c.kind='tool' AND c.capability_id IN ('plugin.keeco-office','collaboration.office')
          AND m.kind='model' AND m.run_id=c.run_id
          AND m.task_id=c.task_id AND m.generation=c.generation
          AND m.result @> jsonb_build_object('toolCalls',
            jsonb_build_array(jsonb_build_object('id',c.input->>'toolCallId')))
        ORDER BY m.created_at DESC,m.id DESC LIMIT 1
      ) model_call ON true
      ORDER BY r.created_at,r.id,c.created_at,c.id`,
        [run.collaboration_id, run.tenant_id, run.id]
      )
    ).rows;
    // A snapshot must not occupy a pool connection waiting behind another
    // projection. The native calls still provide current Office receipts;
    // the next successful projection catches up the activity event window.
    if (skipWhenBusy && !lock?.rows[0]?.locked) return calls;
    const previous = new Map(
      (await this.latest(client, run)).map((event) => [event.payload.activityId, event])
    );
    const oldWindow = await this.window(client, run);
    const ids = calls.map((call) => activityId(call.id));
    const floor = oldWindow.floorActivityId ? ids.indexOf(oldWindow.floorActivityId) : -1;
    const terminal = (call: CallRow) =>
      ['succeeded', 'failed', 'canceled', 'unknown'].includes(call.status);
    const retainedFrom = (start: number) =>
      ids.filter((_, index) => index >= start || !terminal(calls[index]!));
    let hotIds = retainedFrom(floor + 1);
    let epoch = oldWindow.epoch;
    let floorActivityId = oldWindow.floorActivityId;
    if ((oldWindow.floorActivityId && floor < 0) || hotIds.length > 256) {
      const start = Math.max(0, ids.length - 192);
      floorActivityId = ids[start - 1] ?? null;
      hotIds = retainedFrom(start);
    }
    // Active operations remain visible even before the historical floor. Once
    // they settle, reset the epoch so the original client removes the old row.
    if (
      floorActivityId !== oldWindow.floorActivityId ||
      oldWindow.activityIds.some((id) => !hotIds.includes(id))
    )
      epoch += 1;
    const hot = new Set(hotIds);
    for (const call of calls) {
      const id = activityId(call.id);
      const prior = previous.get(id);
      if (call.kind === 'model' && !call.task_status)
        throw new Error('Model activity has no durable native task');
      const stepScoped = Boolean(call.task_status && exactNumber(call.turn) > 0);
      const coordinates = stepScoped
        ? {
            scope: 'step' as const,
            stepId: call.task_id,
            turn: exactNumber(call.turn),
            sequence: call.kind === 'model' ? 1 : exactNumber(call.sequence)
          }
        : { scope: 'run' as const };

      const completed = terminal(call);
      const operation = call.kind === 'tool' ? safeIdentifier(call.operation, 64) : null;
      const details = callDetails(call);
      if (call.status === 'unknown')
        details.push({
          label: '执行结果待核对',
          items: [[{ label: '状态', text: '外部操作结果未知，不会自动重新执行。' }]]
        });
      const base = {
        activityId: id,
        parentActivityId: stepScoped ? call.task_id : `run:${call.run_id}`,
        scope: coordinates.scope,
        ...(stepScoped ? { sequence: coordinates.sequence } : {}),
        kind: call.kind === 'model' ? ('analysis' as const) : ('tool' as const),
        status: (call.status === 'intended'
          ? 'pending'
          : call.status === 'dispatched'
            ? 'running'
            : call.status === 'canceled'
              ? 'cancelled'
              : call.status === 'succeeded'
                ? 'succeeded'
                : 'failed') as CollaborationActivity['status'],
        subject: call.capability_id,
        ...(operation ? { operation } : {}),
        ...(call.started_at ? { startedAt: call.started_at.toISOString() } : {}),
        ...(completed ? { completedAt: call.updated_at.toISOString() } : {}),
        ...(details.length ? { details } : {})
      };
      const digest = createHash('sha256')
        .update(JSON.stringify({ ...base, coordinates }))
        .digest('hex');
      const activityEpoch = hot.has(id) ? epoch : (prior?.payload.epoch ?? Math.max(1, epoch - 1));
      if (prior?.payload.projectionDigest === digest && prior.payload.epoch === activityEpoch)
        continue;
      const revision = (prior?.payload.revision ?? 0) + 1;
      const activity = { ...base, revision };
      await this.emit(
        client,
        run,
        'activity.upsert',
        {
          activityId: id,
          parentActivityId: base.parentActivityId,
          ...coordinates,
          epoch: activityEpoch,
          revision,
          projectionDigest: digest,
          activity
        },
        call.updated_at
      );
    }
    const window = { epoch, floorActivityId, activityIds: hotIds };
    if (
      window.epoch !== oldWindow.epoch ||
      window.floorActivityId !== oldWindow.floorActivityId ||
      JSON.stringify(window.activityIds) !== JSON.stringify(oldWindow.activityIds)
    )
      await this.emit(client, run, 'activity.window', { window }, new Date());
    return calls;
  }

  async refresh(runId: string): Promise<void> {
    await this.transaction(async (client) => {
      const run = await this.outer(client, runId);
      if (run) await this.project(client, run);
    });
  }

  async activities(
    actor: CollaborationReadActor,
    input: Parameters<CollaborationObservations['activities']>[1]
  ) {
    return this.transaction(async (client) => {
      const run = await this.outer(client, input.runId);
      if (
        !run ||
        run.collaboration_id !== input.collaborationId ||
        run.tenant_id !== actor.tenantId ||
        !(await this.allowed(client, actor, input.collaborationId))
      )
        return null;
      await this.project(client, run);
      const events = await this.latest(client, run);
      const boundary = input.beforeActivityId
        ? events.find((event) => event.payload.activityId === input.beforeActivityId)?.seq
        : undefined;
      const eligible = events
        .filter((event) =>
          input.before > 0
            ? exactNumber(event.seq) < input.before
            : !input.beforeActivityId ||
              (boundary !== undefined && exactNumber(event.seq) <= exactNumber(boundary))
        )
        .sort((a, b) => exactNumber(b.seq) - exactNumber(a.seq));
      const page = eligible.slice(0, input.limit);
      if (!(await this.allowed(client, actor, input.collaborationId))) return null;
      return {
        activities: page.map((event): CollaborationActivityItem => ({
          eventSequence: exactNumber(event.seq),
          epoch: event.payload.epoch,
          scope: event.payload.scope,
          ...(event.payload.stepId
            ? {
                stepId: event.payload.stepId,
                turn: event.payload.turn!,
                sequence: event.payload.sequence!
              }
            : {}),
          activity: event.payload.activity,
          occurredAt: event.occurred_at.toISOString()
        })),
        nextBefore: page.length ? exactNumber(page.at(-1)!.seq) : 0,
        hasMore: eligible.length > input.limit
      };
    });
  }

  async runView(runId: string): Promise<CollaborationRunObservation | null> {
    return this.transaction(async (client) => {
      const run = await this.outer(client, runId);
      if (!run) return null;
      const calls = await this.project(client, run, true);
      const window = await this.window(client, run);
      const events = new Map(
        (await this.latest(client, run)).map((event) => [event.payload.activityId, event])
      );
      const usage = await this.rollup(
        client,
        run.collaboration_id,
        run.tenant_id,
        run.id,
        null,
        false,
        false
      );
      if (!usage) return null;
      const steps = new Map<string, CollaborationObservedStep>();
      const hot = new Set(window.activityIds);
      for (const call of calls) {
        if (call.kind !== 'model') continue;
        const status: CollaborationObservedStep['status'] =
          call.task_status === 'canceled'
            ? 'cancelled'
            : call.task_status === 'succeeded'
              ? 'succeeded'
              : call.task_status === 'failed'
                ? 'failed'
                : call.task_status === 'pending'
                  ? 'pending'
                  : 'running';
        let step = steps.get(call.task_id);
        if (!step) {
          step = {
            id: call.task_id,
            role: 'delegate',
            status,
            agentName: call.agent_name,
            attempt: call.attempt_count,
            dependsOn: [],
            agentLoop: { status, turns: [] }
          };
          steps.set(call.task_id, step);
        }
        step.attempt = Math.max(step.attempt, call.attempt_count);
      }
      for (const call of calls) {
        if (!hot.has(activityId(call.id))) continue;
        const event = events.get(activityId(call.id));
        if (event?.payload.scope !== 'step' || !event.payload.stepId || !event.payload.turn)
          continue;
        const step = steps.get(event.payload.stepId);
        if (!step) continue;
        let turn = step.agentLoop.turns.find((item) => item.number === event.payload.turn);
        if (!turn) {
          turn = { number: event.payload.turn, steps: [] };
          step.agentLoop.turns.push(turn);
        }
        turn.steps.push(event.payload.activity);
      }
      for (const step of steps.values()) {
        step.agentLoop.turns.sort((a, b) => a.number - b.number);
        for (const turn of step.agentLoop.turns)
          turn.steps.sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
      }
      const officeCalls = calls.filter(
        (call) => call.kind === 'tool' && OFFICE_CAPABILITIES.has(call.capability_id)
      );
      const officeReceipts = officeCalls.flatMap((call) => {
        if (call.status !== 'succeeded') return [];
        const callId = safeIdentifier(call.id);
        const operation = safeIdentifier(call.operation, 64);
        const documentId = safeIdentifier(call.result_document_id);
        const versionText = call.result_version;
        const digest = call.result_digest;
        const format = call.result_format;
        if (
          !callId ||
          !operation ||
          !documentId ||
          !versionText ||
          !/^[1-9][0-9]{0,14}$/u.test(versionText) ||
          !digest ||
          !/^(?:sha256:)?[0-9a-f]{64}$/u.test(digest) ||
          !format ||
          !OFFICE_FORMATS.has(format)
        )
          return [];
        return [{ callId, operation, documentId, version: Number(versionText), digest, format }];
      });
      return {
        steps: [...steps.values()],
        activities: window.activityIds
          .map((id) => events.get(id)!.payload.activity)
          .filter((activity) => activity.scope === 'run'),
        officeEvidence: {
          totalCalls: officeCalls.length,
          truncated: officeReceipts.length > OFFICE_RECEIPT_LIMIT,
          receipts: officeReceipts.slice(-OFFICE_RECEIPT_LIMIT)
        },
        activityWindow: {
          epoch: window.epoch,
          retained: window.activityIds.length,
          hasEarlier: window.floorActivityId !== null,
          ...(window.floorActivityId ? { historyCursor: window.floorActivityId } : {})
        },
        usage: {
          tokens: usage.tokens,
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
          costMicros: usage.costMicros,
          currency: usage.currency,
          unpricedRequests: usage.unpricedRequests,
          unmeteredAttempts: usage.unmeteredAttempts,
          maxTokens: 0,
          maxCostMicros: 0,
          handoffs: 0,
          replans: 0,
          modelCalls: calls.filter((call) => call.kind === 'model').length,
          toolCalls: calls.filter((call) => call.kind === 'tool').length,
          attempts: calls.reduce((sum, call) => sum + call.attempt_count, 0)
        }
      };
    });
  }

  private async rollup(
    client: Queryable,
    collaborationId: string,
    tenantId: string,
    runId: string | null,
    ownerId: string | null,
    terminalOnly: boolean,
    requireMember: boolean
  ): Promise<CollaborationUsageView | null> {
    const result = await client.query<{
      tokens: string;
      prompt: string;
      completion: string;
      cost: string;
      runs: string;
      metered: string;
      unpriced: string;
      pending: string;
      unmetered: string;
      currencies: string[];
    }>(
      `WITH ${nativeRuns}, allowed AS (${requireMember ? authorized : 'SELECT id FROM collaborations WHERE id=$1 AND tenant_id=$2'}),
      eligible AS (
        SELECT r.* FROM scoped_runs r WHERE ($4::text IS NULL OR
          (r.principal->>'subjectKind'='user' AND r.principal->>'subjectId'=$4))
          AND (NOT $5::boolean OR r.status IN ('succeeded','partial','failed','cancelled'))
      ), attempts AS (
        SELECT DISTINCT a.id, r.principal->>'subjectId' AS subject_id FROM native_runs n
        JOIN eligible r ON r.id=n.outer_id
        JOIN agent_calls c ON c.run_id=n.native_id AND c.kind='model'
        JOIN agent_attempts a ON a.call_id=c.id AND a.run_id=n.native_id
      ), candidates AS (
        SELECT a.id AS attempt_id,u.request_id, u.prompt_tokens::numeric AS prompt,
          u.completion_tokens::numeric AS completion,u.total_tokens::numeric AS tokens,
          u.cost_micros::numeric AS cost,u.currency,0 AS source,u.id AS source_id
        FROM attempts a JOIN usage_events u ON u.tenant_id=$2
          AND coalesce(u.logical_request_id,u.request_id)='attempt:'||a.id AND u.subject_user_id=a.subject_id
        UNION ALL
        SELECT a.id,o.event->>'requestId', (o.event->'usage'->>'promptTokens')::numeric,
          (o.event->'usage'->>'completionTokens')::numeric,
          (o.event->'usage'->>'totalTokens')::numeric,
          (o.event->>'costMicros')::numeric,o.event->>'currency',1,o.id::text
        FROM attempts a JOIN usage_outbox o ON o.event->>'tenantId'=$2
          AND coalesce(o.event->>'logicalRequestId',o.event->>'requestId')='attempt:'||a.id AND o.event->>'subjectUserId'=a.subject_id
      ), facts AS (
        SELECT DISTINCT ON(request_id) * FROM candidates ORDER BY request_id,source,source_id
      ) SELECT
        COALESCE((SELECT SUM(tokens) FROM facts),0)::text AS tokens,
        COALESCE((SELECT SUM(prompt) FROM facts),0)::text AS prompt,
        COALESCE((SELECT SUM(completion) FROM facts),0)::text AS completion,
        COALESCE((SELECT SUM(cost) FROM facts),0)::text AS cost,
        (SELECT COUNT(*) FROM eligible)::text AS runs,
        (SELECT COUNT(*) FROM facts)::text AS metered,
        (SELECT COUNT(*) FROM facts WHERE cost IS NULL)::text AS unpriced,
        (SELECT COUNT(*) FROM facts WHERE source=1)::text AS pending,
        (SELECT COUNT(*) FROM attempts a WHERE NOT EXISTS(SELECT 1 FROM facts f WHERE f.attempt_id=a.id))::text AS unmetered,
        ARRAY(SELECT DISTINCT COALESCE(currency,'') FROM facts WHERE cost IS NOT NULL) AS currencies
      FROM allowed`,
      [collaborationId, tenantId, runId, ownerId, terminalOnly]
    );
    const row = result.rows[0];
    if (!row) return null;
    if (row.currencies.length > 1 || row.currencies.includes(''))
      throw new CollaborationObservationError('usage_currency_mismatch');
    return {
      collaborationId,
      tokens: exactNumber(row.tokens),
      promptTokens: exactNumber(row.prompt),
      completionTokens: exactNumber(row.completion),
      costMicros: exactNumber(row.cost),
      runsCount: exactNumber(row.runs),
      currency: row.currencies[0] ?? null,
      meteredRequests: exactNumber(row.metered),
      unpricedRequests: exactNumber(row.unpriced),
      pendingRequests: exactNumber(row.pending),
      unmeteredAttempts: exactNumber(row.unmetered)
    };
  }
}
