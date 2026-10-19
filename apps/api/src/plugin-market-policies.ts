import type { AgentPlatformStore } from '@keeco/plugins/builtin/agents';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { digestOf, marketFail, sha256Hex } from './plugin-market-shared.js';

export type MarketPolicySource = Pick<AgentPlatformStore, 'getDraft' | 'getWorkflowDraft'>;

export interface MarketSubject {
  kind: 'agent' | 'workflow';
  id: string;
}

export interface DerivedMarketPolicy {
  readonly ref: { policyId: string; revisionId: string; digest: string };
  readonly document: Record<string, unknown>;
}

/** Consumer-owned Agent/Workflow declarations are the source of market slots. */
export async function reconcileSubjectPolicy(options: {
  pool: Pool | PoolClient;
  draftClient?: PoolClient;
  source: MarketPolicySource;
  tenantId: string;
  subject: MarketSubject;
}): Promise<DerivedMarketPolicy> {
  const { tenantId, subject } = options;
  const draft =
    subject.kind === 'agent'
      ? await options.source.getDraft(
          tenantId,
          subject.id,
          options.draftClient ? { client: options.draftClient, lock: 'share' } : undefined
        )
      : await options.source.getWorkflowDraft(
          tenantId,
          subject.id,
          options.draftClient ? { client: options.draftClient, lock: 'share' } : undefined
        );
  if (!draft) throw marketFail.notFound();
  const dependencies = new Map(
    draft.spec.dependencyRequirements.map((dependency) => [dependency.id, dependency])
  );
  const ids = new Set<string>();
  const slots = draft.spec.pluginBindings.map((binding) => {
    if (!binding.id.trim() || ids.has(binding.id))
      throw new Error('Consumer draft has duplicate or invalid plugin bindings');
    ids.add(binding.id);
    const dependency = dependencies.get(binding.pluginDependencyId);
    if (!dependency || dependency.kind !== 'plugin')
      throw new Error('Consumer draft plugin binding has no plugin dependency');
    return {
      slotId: binding.id,
      contract: 'harness.tool.v1',
      assemblyClass: 'execution_extension',
      minSelections: 1,
      maxSelections: 1,
      defaults: [],
      runtimeAttachable: false,
      requiredOperations: [...binding.operations],
      definitionRevisionDigest: dependency.revisionDigest
    };
  });
  const policyId = `consumer-policy.${sha256Hex(JSON.stringify([tenantId, subject.kind, subject.id])).slice(0, 40)}`;
  const revisionId = `revision.${digestOf({ draftId: draft.id, draftDigest: draft.digest, slots }).slice(7, 47)}`;
  const pending = {
    schemaVersion: 'v1',
    ref: { policyId, revisionId, digest: 'pending' },
    consumerKind: subject.kind,
    source: { draftId: draft.id, draftDigest: draft.digest },
    slots,
    conflictRules: [],
    dependencyRules: []
  };
  const ref = { policyId, revisionId, digest: digestOf(pending) };
  const document = { ...pending, ref };
  const inserted = await options.pool.query(
    `INSERT INTO plugin_market_policies
       (tenant_id, subject_kind, subject_id, policy_id, revision_id, digest, document)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (tenant_id, subject_kind, subject_id, policy_id, revision_id) DO NOTHING`,
    [tenantId, subject.kind, subject.id, policyId, revisionId, ref.digest, JSON.stringify(document)]
  );
  if (inserted.rowCount === 0) {
    const stored = (
      await options.pool.query<QueryResultRow>(
        `SELECT digest, document FROM plugin_market_policies
         WHERE tenant_id=$1 AND subject_kind=$2 AND subject_id=$3
           AND policy_id=$4 AND revision_id=$5`,
        [tenantId, subject.kind, subject.id, policyId, revisionId]
      )
    ).rows[0];
    if (stored?.['digest'] !== ref.digest || digestOf(stored['document']) !== digestOf(document))
      throw new Error('Consumer policy revision identity collision');
  }
  return { ref, document };
}
