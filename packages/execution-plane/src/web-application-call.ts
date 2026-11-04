import {
  isBindingIntact,
  nativeToolPreparationQuery,
  PgRunStore,
  runDeadlineAt,
  toolUserArguments,
  type RunRecord
} from '@keeco/agent-runtime';
import type { NativeToolPreparationReference } from '@keeco/contracts';
import { permissionDigest } from '@keeco/plugins/builtin/permissions';
import { workManagementSpecs } from '@keeco/plugins/builtin/work-management';
import { directorySearchSchema } from '@keeco/plugins/builtin/directory/capabilities';
import type { Pool } from 'pg';
import { applicationDomain, applicationPolicyCapability } from './application-permission-port.js';

function webToolSchema(capability: string) {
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
  const required = [[applicationDomain(capability), applicationPolicyCapability(capability)]];
  if (capability.startsWith('project.')) required.push(['sessions', 'sessions.read']);
  const rows = await pool.query<{ mode: string | null }>(
    `SELECT s.mode FROM unnest($2::text[],$3::text[]) AS required(domain,permission)
     LEFT JOIN store_source_items i ON i.owner_kind='account' AND i.owner_id=$1
       AND i.source_identity='keeco.native-descriptions' AND i.source_key=required.domain
     LEFT JOIN account_capability_settings s ON s.account_id=i.owner_id
       AND s.executor_key='application:'||i.item_id AND s.capability=required.permission`,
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
    live.barrier.active ||
    live.leaseGeneration !== run.leaseGeneration ||
    live.binding.closureDigest !== run.binding?.closureDigest ||
    permissionDigest(principal) !== permissionDigest(live.binding.principal) ||
    !((runDeadlineAt(live) ?? Infinity) > Date.now()) ||
    !(await runs.revalidateSessionRun(run.id)).ok
  )
    return false;
  const pin = live.binding.tools.find((entry) => entry.capability === capability);
  if (!pin || pin.plugin || pin.connector || pin.workflow || pin.capabilityVersion !== '1.0.0')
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
    return (await pool.query(query.sql, query.params)).rowCount === 1;
  }
  let original: Record<string, unknown>;
  if (live.executionKind === 'harness') {
    const id = check.callId.startsWith('tool:') ? check.callId : 'tool:' + check.callId;
    const mapping = await pool.query(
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
    const call = await pool.query(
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
