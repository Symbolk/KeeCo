import { isDeepStrictEqual } from 'node:util';
import type { Pool } from 'pg';
import { pgExecutor, pgTransaction } from '@keeco/storage';
import { readResourceIdentity } from '@keeco/identity';
import { pluginComponentBindingSchema } from '@keeco/contracts';
import { pgAccountPluginComponentIsCurrent, type PgAccountPluginUse } from '@keeco/plugin-platform';
import type {
  BoundTool,
  ExecutionBindingAuthorityDeps,
  ExecutionPrincipal
} from '@keeco/agent-runtime';

type Components = NonNullable<ExecutionBindingAuthorityDeps['components']>;

/** A worker consumes the API's original account installation receipt. Its actual
 * domain service and shipped Bundle digest must both match; it owns no second
 * installation, catalog, or permission ledger. */
export function webPluginComponents(options: {
  pool: Pool;
  bundles: readonly {
    packageKey: string;
    digest: string;
    capabilities: readonly string[];
    current(): object | undefined;
  }[];
}): Components {
  const actor = async (principal: ExecutionPrincipal, lock: boolean) => {
    const proof = principal.accountAuthentication;
    if (
      principal.subject.kind !== 'user' ||
      proof?.kind !== 'account-session' ||
      principal.delegatedBy ||
      principal.localOwnerAuthentication ||
      principal.peerAccess ||
      !(await readResourceIdentity(
        pgExecutor(options.pool),
        {
          account: proof,
          user: { id: principal.subject.id, tenantId: principal.tenantId }
        },
        lock
      ))
    )
      throw new Error('plugin_account_required');
    const row = (
      await pgExecutor(options.pool).query<{ tenant_id: string; owner_user_id: string }>(
        `SELECT u.tenant_id,a.owner_user_id FROM identity_accounts a
       JOIN identity_users u ON u.id=a.owner_user_id AND u.status='active'
       JOIN identity_account_memberships m ON m.account_id=a.id AND m.user_id=u.id AND m.tenant_id=u.tenant_id AND m.status='linked'
       WHERE a.id=$1 AND a.status='active' ${lock ? 'FOR SHARE OF a,u,m' : ''}`,
        [proof.accountId]
      )
    ).rows[0];
    if (!row) throw new Error('plugin_owner_unavailable');
    return {
      actor: {
        tenantId: row.tenant_id,
        subjectId: row.owner_user_id,
        subjectKind: 'user' as const
      },
      accountId: proof.accountId
    };
  };
  const contribution = (tool: BoundTool) =>
    options.bundles.find((bundle) => bundle.capabilities.includes(tool.capability));
  const use = async (principal: ExecutionPrincipal, tool: BoundTool, lock: boolean) => {
    const bundle = contribution(tool);
    const service = bundle?.current();
    if (!bundle || !service || !tool.component) throw new Error('plugin_component_unavailable');
    const pin = pluginComponentBindingSchema.parse(tool.component);
    if (
      pin.packageKey !== bundle.packageKey ||
      pin.packageDigest !== bundle.digest ||
      pin.componentId !== 'host'
    )
      throw new Error('plugin_component_host_changed');
    const context: PgAccountPluginUse = { ...(await actor(principal, lock)), binding: pin };
    if (
      !(await pgAccountPluginComponentIsCurrent(pgExecutor(options.pool), context, lock)) ||
      bundle.current() !== service
    )
      throw new Error('plugin_component_changed');
    return { bundle, service, context };
  };
  return {
    async resolve(principal, tool) {
      const bundle = contribution(tool);
      if (!bundle) return undefined;
      if (!bundle.current()) return null;
      // Optional account tools are absent from delegated/device surfaces.
      // Existing pins still require their original account authority below.
      if (
        !tool.component &&
        (principal.subject.kind !== 'user' ||
          principal.accountAuthentication?.kind !== 'account-session' ||
          principal.delegatedBy ||
          principal.localOwnerAuthentication ||
          principal.peerAccess)
      )
        return null;
      const identity = await actor(principal, false);
      const rows = await pgExecutor(options.pool).query<{ binding: unknown }>(
        `SELECT jsonb_build_object('installationId',i.id,'packageId',p.id,'packageKey',p.package_key,
          'packageDigest',p.digest,'controlVersion',i.control_version,'componentId','host','resourceId',a->>'resourceId') binding
         FROM plugin_installations i JOIN plugin_packages p ON p.id=i.package_id AND p.tenant_id=i.tenant_id
         JOIN plugin_standard_controls c ON c.id=i.id AND c.tenant_id=i.tenant_id,
         LATERAL jsonb_array_elements(c.record->'acquisitions') a
         WHERE i.tenant_id=$1 AND i.scope_kind='user' AND i.scope_id=$2 AND p.package_key=$3 AND p.digest=$4
           AND i.desired_state='enabled' AND i.observed_state IN ('active','partially_active')
           AND a->>'componentId'='host' AND a->>'released'='false' AND (a->>'failure') IS NULL`,
        [identity.actor.tenantId, identity.actor.subjectId, bundle.packageKey, bundle.digest]
      );
      if (!rows.rows.length) return null;
      if (rows.rows.length !== 1) throw new Error('plugin_component_ambiguous');
      const binding = pluginComponentBindingSchema.parse(rows.rows[0]!.binding);
      if (tool.component && !isDeepStrictEqual(tool.component, binding))
        throw new Error('plugin_component_changed');
      await use(principal, { ...tool, component: binding }, false);
      return binding;
    },
    async revalidate(principal, tool) {
      await use(principal, tool, false);
    },
    async withCommitGuard(principal, tools, task) {
      const sealedPrincipal = structuredClone(principal),
        sealedTools = structuredClone(tools);
      return pgTransaction(options.pool, async () => {
        const uses: Awaited<ReturnType<typeof use>>[] = [];
        for (const tool of sealedTools) uses.push(await use(sealedPrincipal, tool, true));
        const check = async () => {
          if (
            !isDeepStrictEqual(principal, sealedPrincipal) ||
            !isDeepStrictEqual(tools, sealedTools)
          )
            throw new Error('plugin_component_binding_changed');
          for (const entry of uses)
            if (entry.bundle.current() !== entry.service)
              throw new Error('plugin_component_host_changed');
          for (const tool of sealedTools) await use(sealedPrincipal, tool, true);
        };
        await check();
        const result = await task();
        await check();
        return result;
      });
    }
  };
}
