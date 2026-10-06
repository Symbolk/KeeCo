import type { Pool } from 'pg';
import { isBindingIntact, type ExecutionBinding } from '@keeco/agent-runtime';
import type { ResourceAuthority, SessionResources } from '@keeco/session';
import { SESSION_OFFICE_CAPABILITY } from './collaboration-office.js';
import { OFFICE_PLUGIN_KEY } from './office.js';

/** Recover artifact links from successful native or plugin Office receipts. The document
 * authority must confirm the exact owner/version/digest before a link is made.
 * Assistant prose and read-only inspections never create artifact facts. */
export class PgSessionArtifacts {
  constructor(
    private readonly pool: Pool,
    private readonly resources: SessionResources,
    private readonly authority: Pick<ResourceAuthority, 'describe'>
  ) {}

  async reconcile(scope: { tenantId: string }, sessionId: string): Promise<void> {
    let afterId = '';
    for (;;) {
      const page = await this.pool.query<{
        id: string;
        run_id: string;
        capability_version: string;
        capability_id: string;
        operation: string;
        binding: ExecutionBinding | null;
        source_input_seq: number | null;
        answering_input_seq: number | null;
        result: { documentId?: unknown; version?: unknown; digest?: unknown };
      }>(
        `SELECT c.id,c.run_id,c.capability_id,c.capability_version,c.input->>'operation' AS operation,r.binding,
           r.input->'sessionContext'->'sourceInputSeq' AS source_input_seq,
           r.input->'sessionContext'->'answeringInputSeq' AS answering_input_seq,c.result
         FROM agent_calls c JOIN agent_runs r ON r.id=c.run_id
         WHERE r.tenant_id=$1 AND r.session_id=$2 AND r.run_role<>'child'
           AND c.id>$3 AND c.kind='tool' AND c.status='succeeded' AND c.capability_id=ANY($4::text[])
           AND c.input->>'operation' IN ('create','transact','compose','confirm','undo','export','startgeneration','generatepage','updateoutline')
           AND NOT EXISTS (SELECT 1 FROM session_resource_links l
             WHERE l.tenant_id=$1 AND l.session_id=$2 AND l.source_ref='call:' || c.id
               AND l.relation='artifact_delivery')
         ORDER BY c.id LIMIT 100`,
        [
          scope.tenantId,
          sessionId,
          afterId,
          [SESSION_OFFICE_CAPABILITY, `plugin.${OFFICE_PLUGIN_KEY}`]
        ]
      );
      for (const call of page.rows) {
        const binding = call.binding;
        const tool = binding?.tools.find((value) => value.capability === call.capability_id);
        const nativeOffice = call.capability_id === SESSION_OFFICE_CAPABILITY;
        if (
          !binding ||
          !isBindingIntact(binding) ||
          binding.principal.tenantId !== scope.tenantId ||
          binding.principal.subject.kind !== 'user' ||
          !tool ||
          (nativeOffice
            ? tool.plugin !== null || tool.operations.length !== 0
            : tool.plugin?.packageKey !== OFFICE_PLUGIN_KEY ||
              !tool.plugin.installationId ||
              !tool.operations.includes(call.operation)) ||
          tool.capabilityVersion !== call.capability_version
        )
          continue;
        const result = call.result;
        if (
          !result ||
          typeof result.documentId !== 'string' ||
          !result.documentId ||
          typeof result.version !== 'number' ||
          !Number.isSafeInteger(result.version) ||
          result.version < 1 ||
          typeof result.digest !== 'string' ||
          !/^(?:sha256:)?[a-f0-9]{64}$/.test(result.digest)
        )
          continue;
        const actor = { type: 'human' as const, id: binding.principal.subject.id };
        const resourceId = `document:${result.documentId}`;
        const versionRef = `v${result.version}`;
        const description = await this.authority.describe({
          ...scope,
          actor,
          resourceId,
          versionRef
        });
        if (description?.digest !== `sha256:${result.digest.replace(/^sha256:/, '')}`) continue;
        await this.resources.link(scope, actor, sessionId, {
          relation: 'artifact_delivery',
          resourceId,
          versionRef,
          sourceRef: `call:${call.id}`,
          audience: 'members',
          ...(Number.isSafeInteger(call.source_input_seq) && call.source_input_seq! > 0
            ? { sourceInputSeq: call.source_input_seq! }
            : {}),
          ...(Number.isSafeInteger(call.answering_input_seq) && call.answering_input_seq! > 0
            ? { answeringInputSeq: call.answering_input_seq! }
            : {})
        });
      }
      if (page.rows.length < 100) return;
      afterId = page.rows.at(-1)!.id;
    }
  }
}
