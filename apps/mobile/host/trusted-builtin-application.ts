import { newEntityId } from '@keeco/ids';
import {
  SqliteAppStoreCatalog,
  SqliteAppStoreInstallations,
  type AppStoreSourceInput
} from '@keeco/app-store/portable';
import { NativeAppStoreSourceCore } from '@keeco/plugins/composition/app-store-native-core';
import type { SqliteDriverPort, SqliteDriverStatement } from '@keeco/storage/driver';
import type { CapabilityPermissions } from '@keeco/execution-plane/harness-portable';
import type { TrustedLocalOwnerView } from './trusted-entries.js';
import type { TrustedApplicationRegistry } from './trusted-application-registry.js';
class BuiltinSource extends NativeAppStoreSourceCore {
  constructor(
    catalog: SqliteAppStoreCatalog,
    definitions: AppStoreSourceInput[],
    definition: AppStoreSourceInput,
    retained?: AppStoreSourceInput[]
  ) {
    super(catalog, definitions, [definition], retained);
  }
}
export interface TrustedBuiltinInput {
  driver: SqliteDriverPort;
  resolve: () => Promise<TrustedLocalOwnerView | null>;
  permissions: Pick<CapabilityPermissions, 'assertApplicationPolicy'>;
  applications: TrustedApplicationRegistry;
  active: () => boolean;
}
/** Built-in preparation and final-use fences shared by each mobile domain. */
export async function openTrustedBuiltin(
  input: TrustedBuiltinInput & {
    domain: 'todos' | 'directory' | 'agenda' | 'notifications';
    destination: string;
    definitions: AppStoreSourceInput[];
    definition: AppStoreSourceInput;
    retainedDefinitions?: AppStoreSourceInput[];
    implementation: { entryId: string; name: string; version: string; abi: string };
  }
) {
  const db = input.driver;
  const catalog = await SqliteAppStoreCatalog.open(db),
    installations = await SqliteAppStoreInstallations.open(db),
    source = new BuiltinSource(
      catalog,
      input.definitions,
      input.definition,
      input.retainedDefinitions
    ),
    incarnation = newEntityId();
  const shippedDefinitions = [...input.definitions, ...(input.retainedDefinitions ?? [])];
  let binding:
    | {
        ownerId: string;
        deviceId: string;
        itemId: string;
        installationId: string;
      }
    | undefined;
  const policies: { ownerId: string; itemId: string; domain: typeof input.domain }[] = [];
  async function current(
    capability?: string,
    retained?: { installationId: string; revisionId: string; versionId: string }
  ) {
    if (!input.active()) throw new Error('todos_host_unavailable');
    const live = await input.resolve();
    if (!live) throw new Error('local_owner_required');
    const owner = { kind: 'local-owner' as const, id: live.ownerId },
      target = { kind: 'local-device' as const, host: 'mobile' as const, hostId: live.deviceId };
    if (!binding)
      await db.coordinate(input.domain + ':prepare', async () => {
        if (binding) return;
        const installed = await installations.list(owner);
        const existing = [];
        for (const item of installed) {
          if (!item.effectiveRevisionId || item.target?.hostId !== live.deviceId) continue;
          const revision = await installations.getRevision(owner, item.effectiveRevisionId);
          if (
            revision?.evidence.kind === 'cordis' &&
            revision.evidence.reference === input.implementation.entryId
          )
            existing.push(item);
        }
        // Only an installation that has never completed preparation needs publication data.
        if (!existing.length) {
          for (const definition of [...input.definitions].reverse()) {
            const mapped = await catalog.findSource(
              owner,
              definition.sourceIdentity,
              input.definition.sourceKey,
              definition.revision
            );
            if (!mapped) continue;
            existing.push(...installed.filter((item) => item.itemId === mapped.item.id));
            break;
          }
        }
        if (existing.length > 1) throw new Error('todos_installation_ambiguous');
        let installation = existing[0],
          itemId: string,
          versionId: string;
        if (installation) {
          const revision = installation.effectiveRevisionId
            ? await installations.getRevision(owner, installation.effectiveRevisionId)
            : null;
          const operation = revision
            ? null
            : await installations.getOperation(owner, installation.operationId);
          const planId = revision?.planId ?? operation?.planId,
            plan = planId ? await installations.getPlan(owner, planId) : null;
          if (
            !plan ||
            (!revision &&
              !(await source.verifyHostVersion(owner, installation.itemId, plan.versionId, true)))
          )
            throw new Error('todos_installation_unavailable');
          itemId = installation.itemId;
          versionId = plan.versionId;
        } else {
          const prepared = await source.initializeKey(owner, input.definition.sourceKey);
          itemId = prepared.item.id;
          versionId = prepared.version.id;
          const plan = await installations.createPlan(
            owner,
            { itemId, versionId, host: 'mobile', versionPolicy: 'fixed', configuration: [] },
            target
          );
          installation = (
            await installations.commit(owner, plan.id, input.domain + '-prepare:' + plan.id)
          ).installation;
        }
        if (installation.desiredState !== 'enabled') throw new Error('todos_disabled');
        if (!installation.effectiveRevisionId) {
          const scope = { owner, target, supported: [{ itemId, versionId }] };
          const operation = await installations.claimPreparation(10000, scope, installation.id);
          if (!operation) throw new Error('todos_preparing');
          const done = await installations.completePreparation(
            operation.id,
            operation.attempt,
            {
              kind: 'cordis',
              reference: input.implementation.entryId,
              preparation: {
                owner,
                target,
                operationId: operation.id,
                installationId: installation.id,
                attempt: operation.attempt,
                controlRevision: operation.controlRevision,
                planId: operation.planId,
                bindings: operation.preparationBindings!,
                implementations: [
                  {
                    entryId: input.implementation.entryId,
                    name: input.implementation.name,
                    version: input.implementation.version,
                    abi: input.implementation.abi,
                    incarnation
                  }
                ]
              }
            },
            scope
          );
          if (!done) throw new Error('todos_preparation_stale');
        }
        binding = {
          ownerId: live.ownerId,
          deviceId: live.deviceId,
          itemId,
          installationId: installation.id
        };
        policies.push({ ownerId: live.ownerId, itemId, domain: input.domain });
        refresh();
      });
    const saved = binding!;
    if (saved.ownerId !== live.ownerId || saved.deviceId !== live.deviceId)
      throw new Error('todos_owner_changed');
    if (retained && retained.installationId !== saved.installationId)
      throw new Error('todos_application_not_admitted');
    const installation = await installations.get(owner, saved.installationId);
    const revisionId = retained?.revisionId ?? installation?.effectiveRevisionId;
    const receipt = revisionId ? await installations.getRevision(owner, revisionId) : null;
    const plan = receipt ? await installations.getPlan(owner, receipt.planId) : null;
    const node = plan?.graph[0];
    const implementation = receipt?.evidence.preparation?.implementations[0];
    if (
      !installation ||
      !receipt ||
      !plan ||
      plan.graph.length !== 1 ||
      !node ||
      receipt.evidence.kind !== 'cordis' ||
      receipt.evidence.reference !== input.implementation.entryId ||
      implementation?.entryId !== input.implementation.entryId ||
      implementation?.name !== input.implementation.name ||
      implementation?.abi !== input.implementation.abi ||
      implementation?.version !== input.implementation.version ||
      node.itemId !== saved.itemId ||
      node.versionId !== plan.versionId ||
      (retained && retained.versionId !== plan.versionId) ||
      !shippedDefinitions.some(
        (definition) =>
          definition.version.artifactDigest === node.artifactDigest &&
          JSON.stringify(definition.version.manifest) === JSON.stringify(node.manifest)
      ) ||
      (capability && !node.manifest.permissions.includes(capability))
    )
      throw new Error('todos_application_not_admitted');
    const scope = {
      owner,
      target,
      supported: [{ itemId: node.itemId, versionId: node.versionId }]
    };
    const revision = await installations.getAdmittedRevision(
      owner,
      saved.installationId,
      scope,
      revisionId!
    );
    if (!revision) throw new Error('todos_application_not_admitted');
    return { live, installation, revision, scope, versionId: node.versionId };
  }
  const refresh = input.applications.register(
    input.domain,
    async (run, capability, retained) => {
      const result = await current(capability, retained);
      const principal = run.input.principal?.localOwnerAuthentication;
      if (principal?.ownerId !== result.live.ownerId || principal.deviceId !== result.live.deviceId)
        return null;
      if (
        retained &&
        (retained.ownerId !== result.live.ownerId ||
          retained.destination !== input.destination ||
          retained.controlRevision > result.installation.controlRevision)
      )
        return null;
      return {
        ownerId: result.live.ownerId,
        installationId: result.installation.id,
        revisionId: result.revision.id,
        versionId: result.versionId,
        controlRevision: retained?.controlRevision ?? result.installation.controlRevision,
        destination: input.destination
      };
    },
    () => policies,
    async (capability, expected) => {
      const result = await current(capability, expected);
      if (result.installation.controlRevision !== expected.controlRevision)
        throw new Error('application_installation_stale');
      return installations.useCommitGuards(result.installation, result.scope, expected.revisionId);
    }
  );

  return {
    async admit(capability: string) {
      const admitted = await current(capability),
        policy = await input.permissions.assertApplicationPolicy(
          admitted.live.scope.userId,
          capability
        );
      const guards: SqliteDriverStatement[] = [
        ...(await installations.useCommitGuards(admitted.installation, admitted.scope)),
        {
          sql: "SELECT 1 WHERE COALESCE((SELECT revision FROM account_capability_settings WHERE owner_id=? AND executor_key=? AND capability=?),0)=? AND NOT EXISTS(SELECT 1 FROM account_capability_settings WHERE owner_id=? AND executor_key=? AND capability=? AND mode='deny')",
          params: [
            policy.subjectId,
            policy.key,
            capability,
            policy.settingsRevision,
            policy.subjectId,
            policy.key,
            capability
          ],
          expectRows: 1
        },
        {
          sql: 'SELECT owner_id FROM host_owners WHERE singleton=1 AND owner_id=? AND device_id=?',
          params: [admitted.live.ownerId, admitted.live.deviceId],
          expectRows: 1
        },
        {
          sql: "SELECT id FROM identity_users WHERE id=? AND tenant_id=? AND status='active'",
          params: [admitted.live.scope.userId, admitted.live.scope.tenantId],
          expectRows: 1
        }
      ];
      const transaction = async (statements: SqliteDriverStatement[]) => {
        if (!input.active()) throw new Error('todos_host_unavailable');
        return db.transaction([...guards, ...statements]);
      };

      const driver: SqliteDriverPort = {
        path: db.path,
        query: async (sql, params) =>
          (await transaction([{ sql, ...(params ? { params } : {}) }]))[guards.length]!,
        transaction: async (statements) =>
          (await transaction([...statements])).slice(guards.length),
        coordinate: (key, action) => db.coordinate(key, action),
        migrate: (...args) => db.migrate(...args),
        beforeClose: (drain) => db.beforeClose(drain),
        close: () => db.close()
      };
      return { owner: admitted.live, driver };
    }
  };
}
