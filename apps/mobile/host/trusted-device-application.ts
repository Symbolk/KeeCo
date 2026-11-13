import type { TrustedApplicationRegistry } from './trusted-application-registry.js';
import { newEntityId } from '@keeco/ids';
import { SqliteAppStoreCatalog, SqliteAppStoreInstallations } from '@keeco/app-store/portable';
import {
  NativeAppStoreSource,
  LEGACY_DEVICE_APPLICATION_REVISION,
  DEVICE_APPLICATION_REVISION
} from '@keeco/plugins/composition/device-application';
import {
  SqliteApplicationPermissionDeclarations,
  type ApplicationInstallationPredicates,
  type CapabilityPermissions
} from '@keeco/execution-plane/harness-portable';
import type { SqliteDriverPort } from '@keeco/storage/driver';
import type { RunStore } from '@keeco/agent-runtime/portable';
import type { TrustedLocalOwnerView } from './trusted-entries.js';
import {
  deviceExecutionDescriptionSchema,
  parseDeviceExecutionJson,
  type TrustedDeviceExecutionFacility
} from '../src/trusted-device-execution.js';

/** Adapter over the existing catalog/installations/declarations. No grant or installation mirror. */
export async function openTrustedDeviceApplication(input: {
  driver: SqliteDriverPort;
  runs: Pick<RunStore, 'getRun' | 'revalidateSessionRun'>;
  permissions: Pick<CapabilityPermissions, 'attachApplications'>;
  resolve: () => Promise<TrustedLocalOwnerView | null>;
  facility: TrustedDeviceExecutionFacility;
  active: () => boolean;
  applications?: TrustedApplicationRegistry;
}) {
  const catalog = await SqliteAppStoreCatalog.open(input.driver);
  const installations = await SqliteAppStoreInstallations.open(input.driver);
  const source = new NativeAppStoreSource(catalog);
  const policies: { ownerId: string; itemId: string; domain: 'computer' }[] = [];
  // Cordis instance identity; native incarnation remains a separate protocol fence.
  const incarnation = newEntityId();
  let prepared:
    | {
        ownerId: string;
        deviceId: string;
        itemId: string;
        versionId: string;
        installationId: string;
        nativeIncarnation: string;
      }
    | undefined;
  let preparing: Promise<void> | undefined;
  const probe = () => {
    if (!input.active()) throw new Error('device_application_disposed');
    const description = deviceExecutionDescriptionSchema.parse(
      parseDeviceExecutionJson(input.facility.describe())
    );
    if (
      (!description.capabilities.available && !description.readQueries) ||
      description.capabilities.permissionStates.some(
        (p) => !['granted', 'not_applicable'].includes(p.state)
      )
    )
      throw new Error('device_execution_unavailable');
    return description;
  };
  async function prepare() {
    const live = await input.resolve();
    if (!live) throw new Error('local_owner_required');
    const native = probe();
    const owner = { kind: 'local-owner' as const, id: live.ownerId };
    const target = {
      kind: 'local-device' as const,
      host: 'mobile' as const,
      hostId: live.deviceId
    };
    // Resolve durable source ownership, then the already effective installation. A
    // withdrawn listing/new publication never becomes a runtime dependency.
    const mapped =
      (await catalog.findSource(
        owner,
        'keeco.native-descriptions',
        'computer',
        DEVICE_APPLICATION_REVISION
      )) ??
      (await catalog.findSource(
        owner,
        'keeco.native-descriptions',
        'computer',
        LEGACY_DEVICE_APPLICATION_REVISION
      ));
    const existing = mapped
      ? (await installations.list(owner)).filter((i) => i.itemId === mapped.item.id)
      : [];
    if (existing.length > 1) throw new Error('device_application_installation_ambiguous');
    let installation = existing[0];
    let itemId: string, versionId: string;
    if (installation) {
      const revision = installation.effectiveRevisionId
        ? await installations.getRevision(owner, installation.effectiveRevisionId)
        : null;
      const operation = revision
        ? null
        : await installations.getOperation(owner, installation.operationId);
      const planId = revision?.planId ?? operation?.planId;
      const plan = planId ? await installations.getPlan(owner, planId) : null;
      if (
        !plan ||
        plan.itemId !== installation.itemId ||
        !(await source.verifyHostVersion(owner, installation.itemId, plan.versionId, true))
      )
        throw new Error('device_application_not_admitted');
      itemId = installation.itemId;
      versionId = plan.versionId;
    } else {
      const { item, version } = await source.initializeKey(owner, 'computer');
      itemId = item.id;
      versionId = version.id;
      const plan = await installations.createPlan(
        owner,
        { itemId, versionId, host: 'mobile', versionPolicy: 'fixed', configuration: [] },
        target
      );
      installation = (await installations.commit(owner, plan.id, `device-prepare:${plan.id}`))
        .installation;
    }
    const scope = { owner, target, supported: [{ itemId, versionId }] };
    // Reopening the host never re-enables a revoked, disabled or uninstalled application.
    if (installation.desiredState !== 'enabled') throw new Error('device_application_disabled');
    if (!installation.effectiveRevisionId) {
      const operation = await installations.claimPreparation(10_000, scope, installation.id);
      if (!operation) throw new Error('device_application_preparing');
      // Pure read-only host probe: no domain writes/consumer requiring ambient commit guards.
      if (probe().incarnation !== native.incarnation)
        throw new Error('device_execution_stale_incarnation');
      const complete = await installations.completePreparation(
        operation.id,
        operation.attempt,
        {
          kind: 'cordis',
          reference: 'keeco-device-execution',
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
                entryId: 'keeco-device-execution',
                name: 'keeco-device-execution',
                version: '1.0.0',
                abi: 'keeco-device-execution-v1',
                incarnation
              }
            ]
          }
        },
        scope
      );
      if (!complete) throw new Error('device_application_preparation_stale');
    }
    if (probe().incarnation !== native.incarnation)
      throw new Error('device_execution_stale_incarnation');
    prepared = {
      ownerId: live.ownerId,
      deviceId: live.deviceId,
      itemId,
      versionId,
      installationId: installation.id,
      nativeIncarnation: native.incarnation
    };
    if (!policies.length) policies.push({ ownerId: live.ownerId, itemId, domain: 'computer' });
  }
  async function current(capability?: string) {
    if (!prepared) {
      preparing ??= prepare().finally(() => {
        preparing = undefined;
      });
      await preparing;
    }
    const saved = prepared!;
    const live = await input.resolve();
    if (
      !live ||
      live.ownerId !== saved.ownerId ||
      live.deviceId !== saved.deviceId ||
      probe().incarnation !== saved.nativeIncarnation
    )
      throw new Error('device_application_authority_changed');
    const owner = { kind: 'local-owner' as const, id: live.ownerId };
    const target = {
      kind: 'local-device' as const,
      host: 'mobile' as const,
      hostId: live.deviceId
    };
    const installation = await installations.get(owner, saved.installationId);
    const revision = await installations.getAdmittedRevision(owner, saved.installationId, {
      owner,
      target,
      supported: [{ itemId: saved.itemId, versionId: saved.versionId }]
    });
    if (
      !installation ||
      !revision ||
      !(await source.verifyHostVersion(owner, saved.itemId, saved.versionId, true))
    )
      throw new Error('device_application_not_admitted');
    if (capability) {
      const version = await catalog.getVersion(owner, saved.itemId, saved.versionId);
      if (!version?.manifest.permissions.includes(capability))
        throw new Error('device_permission_not_declared');
    }
    return {
      ownerId: live.ownerId,
      installationId: saved.installationId,
      revisionId: revision.id,
      versionId: saved.versionId,
      controlRevision: installation.controlRevision,
      destination: '本机设备操作'
    };
  }
  const resolveScope = async (
    run: Parameters<Parameters<typeof SqliteApplicationPermissionDeclarations.open>[2]>[0],
    capability: string
  ) => {
    if (!capability.startsWith('computer.')) return null;
    const scope = await current(capability);
    return run.input.principal?.localOwnerAuthentication?.ownerId === scope.ownerId ? scope : null;
  };
  const predicates: ApplicationInstallationPredicates = async (capability, expected) => {
    const live = await current(capability);
    if (Object.entries(expected).some(([key, value]) => live[key as keyof typeof live] !== value))
      throw new Error('application_installation_stale');
    const owner = { kind: 'local-owner' as const, id: expected.ownerId };
    const record = await installations.get(owner, expected.installationId);
    if (!record?.target || record.controlRevision !== expected.controlRevision)
      throw new Error('application_installation_stale');
    return installations.useCommitGuards(
      record,
      {
        owner,
        target: record.target,
        supported: [{ itemId: record.itemId, versionId: expected.versionId }]
      },
      expected.revisionId
    );
  };
  const refreshPolicies = input.applications?.register(
    'computer',
    resolveScope,
    () => policies,
    predicates
  );
  const declarations =
    input.applications?.declarations ??
    (await SqliteApplicationPermissionDeclarations.open(
      input.driver,
      input.runs,
      resolveScope,
      policies
    ));
  if (!input.applications) {
    declarations.bindInstallationPredicates(predicates);
    input.permissions.attachApplications(declarations);
  }
  const admitted = async (capability?: string) => {
    const result = await current(capability);
    refreshPolicies?.();
    return result;
  };
  return {
    current: admitted,
    declarations,
    catalog,
    installations,
    resetNative: () => {
      prepared = undefined;
    }
  };
}
