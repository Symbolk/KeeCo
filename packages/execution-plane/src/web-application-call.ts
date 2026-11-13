import {
  isBindingIntact,
  nativeToolPreparationQuery,
  PgRunStore,
  runDeadlineAt,
  toolUserArguments,
  type RunRecord
} from '@keeco/agent-runtime';
import type { NativeToolDispatchReference, NativeToolPreparationReference } from '@keeco/contracts';
import { permissionDigest } from '@keeco/plugins/builtin/permissions';
import { workManagementSpecs } from '@keeco/plugins/builtin/work-management';
import {
  projectFileReadSchema,
  projectFileWriteSchema
} from '@keeco/plugins/builtin/project-files';
import { sessionAttachmentReadSchema } from '@keeco/plugins/builtin/sessions';
import { readResourceIdentity } from '@keeco/identity';
import { directorySearchSchema } from '@keeco/plugins/builtin/directory/capabilities';
import type { Pool } from 'pg';
import { pgExecutor, pgResourceMutation, requirePgResourceResult } from '@keeco/storage';
import { personalTodoToolSchemas } from '@keeco/plugins/builtin/personal-todos';
import { applicationDomain, applicationPolicyCapability } from './application-permission-port.js';

function webToolSchema(capability: string) {
  if (capability === 'project.files.write') return projectFileWriteSchema;
  if (capability === 'project.files.read') return projectFileReadSchema;
  if (capability === 'session.attachment.read') return sessionAttachmentReadSchema;
  if (Object.hasOwn(personalTodoToolSchemas, capability))
    return personalTodoToolSchemas[capability as keyof typeof personalTodoToolSchemas];
  return capability === 'organization.people.search' || capability === 'organization.teams.search'
    ? directorySearchSchema
    : workManagementSpecs.find(
        (operation) => operation.id.startsWith('project.') && operation.id === capability
      )?.schema;
}

/** Unset permissions require the owner to confirm this particular call. */
export async function webApplicationMode(pool: Pool, run: RunRecord, capability: string) {
  if (!webToolSchema(capability)) return undefined;
  const auth = run.input.principal?.accountAuthentication;
  if (auth?.kind !== 'account-session') return 'deny';
  if (Object.hasOwn(personalTodoToolSchemas, capability)) {
    const pins = run.binding?.tools.find((t) => t.capability === capability)?.applicationSources;
    if (pins?.length !== 1) return 'deny';
    const saved = await pgExecutor(pool).query<{ mode: string | null; enabled: boolean }>(
      'SELECT mode,enabled FROM account_capability_settings WHERE account_id=$1 AND executor_key=$2 AND capability=$3',
      [auth.accountId, 'application:' + pins[0]!.itemId, capability]
    );
    const row = saved.rows[0];
    const mode = row?.mode ?? (row ? (row.enabled ? 'allow' : 'deny') : 'unset');
    return mode === 'allow' || mode === 'deny' ? mode : 'ask';
  }
  const required = [[applicationDomain(capability), applicationPolicyCapability(capability)]];
  if (capability === 'session.attachment.read')
    required.push(['documents', 'documents.read'], ['sessions', 'sessions.read']);
  if (capability === 'project.files.write') required.push(['projects', 'projects.files.read']);
  if (capability.startsWith('project.')) required.push(['sessions', 'sessions.read']);
  const rows = await pgExecutor(pool).query<{ mode: string | null }>(
    `SELECT COALESCE(s.mode,CASE WHEN s.enabled THEN 'allow' WHEN NOT s.enabled THEN 'deny' END) AS mode FROM unnest($2::text[],$3::text[]) AS required(domain,permission)
     LEFT JOIN store_source_items i ON i.owner_kind='account' AND i.owner_id=$1
       AND i.source_identity='keeco.native-descriptions' AND i.source_key=required.domain
     LEFT JOIN applications a ON a.owner_kind='account' AND a.owner_id=$1
       AND a.kind='builtin' AND a.app_key='keeco.'||required.domain
       AND required.domain IN ('files','documents')
     LEFT JOIN account_capability_settings s ON s.account_id=$1
       AND s.executor_key='application:'||COALESCE(i.item_id,a.id) AND s.capability=required.permission`,
    [
      auth.accountId,
      required.map(([domain]) => domain),
      required.map(([, permission]) => permission)
    ]
  );
  if (rows.rows.some((row) => row.mode === 'deny')) return 'deny';
  return rows.rows.every((row) => row.mode === 'allow') ? 'allow' : 'ask';
}

type Check = { run: RunRecord; capability: string; args: Record<string, unknown> } & (
  | { preparation: NativeToolPreparationReference }
  | { callId: string; approved: () => Promise<boolean> }
);

/** Web project management and enterprise directory operations use the server session
 * ledger. Only its original, live call can provide a declaration for this resource owner. */
export async function webApplicationCall(pool: Pool, check: Check): Promise<boolean> {
  const { run, capability, args } = check;
  const schema = webToolSchema(capability);
  if (!schema) return false;
  const runs = new PgRunStore(pool);
  const live = await runs.getRun(run.id);
  const principal = live?.input.principal;
  const auth = principal?.accountAuthentication;
  if (
    !live?.binding ||
    !isBindingIntact(live.binding) ||
    !principal ||
    auth?.kind !== 'account-session' ||
    principal.subject.kind !== 'user' ||
    principal.delegatedBy ||
    principal.peerAccess ||
    principal.tenantId !== live.tenantId ||
    principal.workspaceId !== live.workspaceId ||
    live.status !== 'running' ||
    (capability === 'project.files.write' && live.executionKind !== 'harness') ||
    live.barrier.active ||
    live.leaseGeneration !== run.leaseGeneration ||
    live.binding.closureDigest !== run.binding?.closureDigest ||
    permissionDigest(principal) !== permissionDigest(live.binding.principal) ||
    !((runDeadlineAt(live) ?? Infinity) > Date.now()) ||
    (capability.startsWith('project.files.') && !live.input.sessionContext?.sessionId) ||
    !(
      await runs.revalidateSessionRun(
        run.id,
        capability.startsWith('project.files.') ? live.input.sessionContext?.sessionId : undefined
      )
    ).ok
  )
    return false;
  const pin = live.binding.tools.find((entry) => entry.capability === capability);
  if (!pin || pin.plugin || pin.connector || pin.workflow || pin.capabilityVersion !== '1.0.0')
    return false;

  if (
    !(await readResourceIdentity(pgExecutor(pool), {
      account: auth,
      user: { id: principal.subject.id, tenantId: live.tenantId }
    }))
  )
    return false;
  const mode = await webApplicationMode(pool, live, capability);
  if (mode === 'deny' || (mode === 'ask' && 'callId' in check && !(await check.approved())))
    return false;

  if ('preparation' in check) {
    const ref = check.preparation;
    if (
      ref.kind !== 'native-tool-preparation' ||
      ref.runId !== live.id ||
      ref.bindingDigest !== live.binding.closureDigest ||
      ref.generation !== live.leaseGeneration ||
      !ref.callId.startsWith('tool:') ||
      !schema.safeParse(args).success
    )
      return false;
    const query = nativeToolPreparationQuery(ref, false);
    return (await pgExecutor(pool).query(query.sql, query.params)).rowCount === 1;
  }
  let original: Record<string, unknown>;
  if (live.executionKind === 'harness') {
    const id = check.callId.startsWith('tool:') ? check.callId : 'tool:' + check.callId;
    const mapping = await pgExecutor(pool).query(
      `SELECT m.runtime_session_id,m.writer_fence,c.attempt_id FROM agent_session_mappings m
       JOIN agent_call_correlations c ON c.run_id=m.run_id AND c.writer_fence=m.writer_fence
       WHERE m.run_id=$1 AND c.call_id=$2 AND m.released_at IS NULL`,
      [live.id, id]
    );
    if (mapping.rowCount !== 1) return false;
    const row = mapping.rows[0];
    const receipt = await runs.readNativeToolDispatch({
      kind: 'native-tool',
      runId: live.id,
      callId: id,
      attemptId: row.attempt_id,
      runtimeSessionId: row.runtime_session_id,
      writerFence: row.writer_fence,
      bindingDigest: live.binding.closureDigest,
      generation: live.leaseGeneration
    });
    if (!receipt || receipt.capabilityId !== capability) return false;
    original = receipt.arguments;
  } else {
    const call = await pgExecutor(pool).query(
      `SELECT c.input,a.id FROM agent_calls c JOIN agent_attempts a ON a.call_id=c.id AND a.run_id=c.run_id
       JOIN agent_runs r ON r.id=c.run_id WHERE c.run_id=$1 AND c.id=$2 AND c.kind='tool'
       AND c.capability_id=$3 AND c.capability_version=$4 AND a.target_id='native-agent-tools'
       AND a.status='in-flight' AND keeco_owns_execution(r.execution_scope)`,
      [live.id, check.callId, capability, pin.capabilityVersion]
    );
    if (
      call.rowCount !== 1 ||
      !(await runs.isDispatchCurrent({
        runId: live.id,
        callId: check.callId,
        attemptId: call.rows[0].id,
        generation: live.leaseGeneration,
        bindingDigest: live.binding.closureDigest
      }))
    )
      return false;
    original = toolUserArguments(call.rows[0].input);
  }
  const declared = schema.safeParse(original);
  const actual = schema.safeParse(args);
  return (
    declared.success &&
    actual.success &&
    permissionDigest(declared.data) === permissionDigest(actual.data)
  );
}

/** The resource mutation and these locks share the project store transaction.
 * The supplied fence belongs to the worker that actually entered the tool. */
export function withWebProjectFileWrite<T>(
  pool: Pool,
  ref: NativeToolDispatchReference,
  actor: { tenantId: string; userId: string },
  sessionId: string,
  args: Record<string, unknown>,
  save: () => Promise<T>
): Promise<T> {
  return pgResourceMutation(pool, 'project.files.write', ref, async (db) => {
    const runs = new PgRunStore(pool);
    const run = await runs.getRun(ref.runId);
    const auth = run?.input.principal?.accountAuthentication;
    if (
      !run ||
      auth?.kind !== 'account-session' ||
      run.input.principal?.subject.id !== actor.userId ||
      run.tenantId !== actor.tenantId ||
      run.input.sessionContext?.sessionId !== sessionId
    )
      throw new Error('project_write_principal_invalid');
    if (
      !(await readResourceIdentity(
        db,
        { account: auth, user: { id: actor.userId, tenantId: actor.tenantId } },
        true
      ))
    )
      throw new Error('project_write_principal_invalid');
    // Serialize settings even before the first catalog mapping or setting exists.
    for (const permission of ['projects.files.read', 'projects.files.write', 'sessions.read'])
      await db.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))', [
        JSON.stringify([auth.accountId, permission])
      ]);
    await db.query(
      `SELECT s.id FROM sessions s JOIN session_memberships m ON m.session_id=s.id
      WHERE s.id=$1 AND s.tenant_id=$2 AND m.principal_type='human' AND m.principal_id=$3
      FOR SHARE OF s,m`,
      [sessionId, actor.tenantId, actor.userId]
    );
    const original = await runs.readNativeToolDispatch(ref, true);
    if (
      original?.capabilityId !== 'project.files.write' ||
      permissionDigest(original.arguments) !== permissionDigest(args)
    )
      throw new Error('project_write_dispatch_invalid');
    if (original.resourceCommit === 'pg-atomic-v1') requirePgResourceResult();
    const callId = ref.callId.slice('tool:'.length);
    if (
      !(await webApplicationCall(pool, {
        run,
        capability: 'project.files.write',
        args,
        callId,
        approved: async () =>
          (
            await db.query(
              `SELECT 1 FROM agent_run_tool_approvals WHERE run_id=$1 AND call_id=$2 AND tool_name=$3
         AND decided_by=$4 AND arguments_json=$5::jsonb AND status='approved' FOR SHARE`,
              [ref.runId, callId, 'project.files.write', actor.userId, JSON.stringify(args)]
            )
          ).rowCount === 1
      }))
    )
      throw new Error('project_write_authorization_revoked');
    const result = await save();
    if (!(await runs.readNativeToolDispatch(ref)))
      throw new Error('project_write_dispatch_invalid');
    return result;
  });
}
