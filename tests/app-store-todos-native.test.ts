import { installedTodoSource } from '../apps/api/src/local-todos-authority.js';
import { localAppStoreSourceBindings } from '../apps/api/src/app-store-source-bindings.js';
import { buildExecutionBinding, SqliteRunStore } from '@keeco/agent-runtime';
import { SqliteAuthorityCeilingSource } from '@keeco/identity';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import {
  SqliteAppStoreCatalog,
  SqliteAppStoreInstallations,
  publicationBinding
} from '@keeco/app-store';
import { PersonalTodos } from '@keeco/plugins/builtin/personal-todos';
import { ensureTestLocalOwner } from './helpers/local-owner.js';
import { NativeAppStoreSource } from '../packages/plugins/dist/composition/app-store-native.js';
import { nativeAppStoreDescriptionHistory } from '../packages/plugins/dist/composition/app-store-native-definitions.js';
import {
  AppStoreBuiltinHost,
  todosHostDefinition,
  findNativeTodosApplication
} from '../packages/plugins/dist/composition/app-store-agenda-host.js';

it.each(['failed', 'pending', 'disabled'] as const)(
  'retains old todos %s intent and migrates only terminal enabled legacy preparation',
  async (state) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-todos-native-')),
      db = await SqliteDatabase.open(join(root, 'data.sqlite'));
    let host: AppStoreBuiltinHost | undefined;
    try {
      const identity = await ensureTestLocalOwner(db),
        owner = { kind: 'local-owner' as const, id: identity.ownerId };
      const service = await PersonalTodos.sqlite(db);
      const todo = await service.create(owner.id, { title: '旧待办', commandKey: 'old' });
      const catalog = await SqliteAppStoreCatalog.open(db),
        installations = await SqliteAppStoreInstallations.open(db),
        source = new NativeAppStoreSource(catalog);
      const legacyDefinition = nativeAppStoreDescriptionHistory().find(
        (d) => d.sourceKey === 'todos' && d.revision === '2026.10.31.1'
      )!;
      const reserved = await catalog.reserveSource(owner, legacyDefinition);
      const evidence = (await source.verify(
        await publicationBinding(catalog, owner, reserved.item.id, reserved.version.id)
      ))!;
      await catalog.publishAdmitted(owner, reserved.item.id, reserved.version.id, 0, {
        id: newEntityId(),
        acceptedAt: new Date().toISOString(),
        evidence
      });
      await source.initialize(owner);
      const old = (await catalog.findSource(
        owner,
        'keeco.native-descriptions',
        'todos',
        '2026.10.31.1'
      ))!;
      const current = (await findNativeTodosApplication(catalog, owner))!;
      const target = {
        kind: 'local-device' as const,
        host: 'desktop' as const,
        hostId: identity.deviceId
      };
      const oldPlan = await installations.createPlan(
        owner,
        {
          itemId: old.item.id,
          versionId: old.source!.versionId,
          host: 'desktop',
          versionPolicy: 'fixed',
          configuration: []
        },
        target
      );
      const previous = await installations.commit(owner, oldPlan.id, 'legacy-create');
      const oldScope = {
        owner,
        target,
        supported: [{ itemId: old.item.id, versionId: old.source!.versionId }]
      };
      if (state === 'failed') {
        const claimed = (await installations.claimPreparation(10000, oldScope))!;
        await installations.failPreparation(
          claimed.id,
          claimed.attempt,
          'app_store_host_unavailable',
          oldScope
        );
      }
      if (state === 'disabled')
        await installations.control(owner, previous.installation.id, {
          action: 'disable',
          expectedRevision: previous.installation.controlRevision,
          idempotencyKey: 'old-stop'
        });
      host = new AppStoreBuiltinHost(
        catalog,
        installations,
        source,
        {
          owner,
          target,
          probe: async () => ({ ...todosHostDefinition.abi, ...(await service.probe()) })
        },
        todosHostDefinition
      );
      await host.tick();
      if (state === 'failed') {
        const admitted = await host.admitted();
        expect(admitted?.plan.versionId).toBe(current.source!.versionId);
      } else if (state === 'pending') {
        expect((await installations.getOperation(owner, previous.operation.id))?.phase).toBe(
          'pending'
        );
        expect(await host.admitted()).toBeNull();
        await host.recover(owner, old.item.id);
        await host.tick();
        expect((await host.admitted())?.plan.versionId).toBe(current.source!.versionId);
      } else {
        expect((await installations.get(owner, previous.installation.id))?.desiredState).toBe(
          'disabled'
        );
        expect(await host.admitted()).toBeNull();
      }
      expect((await service.list(owner.id)).todos).toEqual([todo]);
      expect((await catalog.getSource(owner, old.item.id, old.source!.versionId))?.artifact).toBe(
        nativeAppStoreDescriptionHistory().find(
          (d) => d.sourceKey === 'todos' && d.revision === '2026.10.31.1'
        )!.artifact
      );
    } finally {
      await host?.dispose();
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);

it.each(['withdraw', 'revoke'] as const)(
  'recognizes retained old todo identity after %s without admitting it or preventing later native sources',
  async (control) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-todos-retained-')),
      db = await SqliteDatabase.open(join(root, 'data.sqlite'));
    try {
      const catalog = await SqliteAppStoreCatalog.open(db),
        owner = { kind: 'local-owner' as const, id: newEntityId() },
        source = new NativeAppStoreSource(catalog);
      const definition = nativeAppStoreDescriptionHistory().find(
        (d) => d.sourceKey === 'todos' && d.revision === '2026.10.31.1'
      )!;
      const reserved = await catalog.reserveSource(owner, definition),
        binding = await publicationBinding(catalog, owner, reserved.item.id, reserved.version.id),
        evidence = (await source.verify(binding))!;
      const published = await catalog.publishAdmitted(
        owner,
        reserved.item.id,
        reserved.version.id,
        0,
        { id: newEntityId(), acceptedAt: new Date().toISOString(), evidence }
      );
      if (control === 'withdraw')
        await catalog.withdraw(owner, published.id, published.head.revision);
      else
        await catalog.revokeVersion(
          owner,
          published.id,
          reserved.version.id,
          published.head.revision
        );
      const result = await source.initialize(owner);
      expect(result.blocked.some((row) => row.sourceKey === 'todos')).toBe(true);
      expect(result.items.some((row) => row.item.name === '飞书')).toBe(true);
      expect((await findNativeTodosApplication(catalog, owner))?.item.id).toBe(published.id);
      expect(
        (await catalog.findSource(owner, 'keeco.native-descriptions', 'todos', '2026.11.01.1'))
          ?.source
      ).toBeNull();
    } finally {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);

it('retains the original desktop Run across an update and rechecks host, revision revocation and disable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-todos-compatible-')),
    db = await SqliteDatabase.open(join(root, 'data.sqlite'));
  let desktop: AppStoreBuiltinHost | undefined, mobile: AppStoreBuiltinHost | undefined;
  try {
    const identity = await ensureTestLocalOwner(db),
      owner = { kind: 'local-owner' as const, id: identity.ownerId };
    const catalog = await SqliteAppStoreCatalog.open(db),
      installations = await SqliteAppStoreInstallations.open(db),
      source = new NativeAppStoreSource(catalog);
    const definition = nativeAppStoreDescriptionHistory().find(
      (d) => d.sourceKey === 'todos' && d.revision === '2026.11.01.1'
    )!;
    expect(
      (await import('node:crypto'))
        .createHash('sha256')
        .update(JSON.stringify(definition))
        .digest('hex')
    ).toBe('a525636ab38503bf492fcc8954403fd59952341e1c440ad8e40a0aab3ff4cfbe');
    const reserved = await catalog.reserveSource(owner, definition);
    const evidence = (await source.verify(
      await publicationBinding(catalog, owner, reserved.item.id, reserved.version.id)
    ))!;
    await catalog.publishAdmitted(owner, reserved.item.id, reserved.version.id, 0, {
      id: newEntityId(),
      acceptedAt: new Date().toISOString(),
      evidence
    });
    const target = {
      kind: 'local-device' as const,
      host: 'desktop' as const,
      hostId: identity.deviceId
    };
    const plan = await installations.createPlan(
      owner,
      {
        itemId: reserved.item.id,
        versionId: reserved.version.id,
        host: 'desktop',
        versionPolicy: 'fixed',
        configuration: []
      },
      target
    );
    const committed = await installations.commit(owner, plan.id, 'desktop-fixed-one');
    await source.initialize(owner);
    const current = (await findNativeTodosApplication(catalog, owner))!;
    expect(current.source!.revision).toBe(todosHostDefinition.revision);
    expect(current.source!.predecessor).toBe('2026.11.08.1');
    const service = await PersonalTodos.sqlite(db);
    const probe = async () => ({ ...todosHostDefinition.abi, ...(await service.probe()) });
    desktop = new AppStoreBuiltinHost(
      catalog,
      installations,
      source,
      { owner, target, probe },
      todosHostDefinition
    );
    await desktop.tick();
    const ready = (await desktop.admitted())!;
    expect(ready.plan.id).toBe(plan.id);
    expect(ready.plan.versionId).toBe(reserved.version.id);
    expect(ready.installation.id).toBe(committed.installation.id);
    expect(ready.revision.evidence.preparation?.target.host).toBe('desktop');
    expect(
      await source.verify(
        await publicationBinding(catalog, owner, current.item.id, current.source!.versionId)
      )
    ).toBeTruthy();
    const mobileTarget = { ...target, host: 'mobile' as const };
    mobile = new AppStoreBuiltinHost(
      catalog,
      installations,
      source,
      { owner, target: mobileTarget, probe },
      todosHostDefinition
    );
    expect(await mobile.admitted()).toBeNull();
    await expect(
      mobile.requireSupported(owner, { ...plan, host: 'mobile' }, mobileTarget)
    ).rejects.toThrow('app_store_host_unavailable');
    expect((await installations.get(owner, committed.installation.id))?.effectiveRevisionId).toBe(
      ready.revision.id
    );
    expect((await catalog.getSource(owner, reserved.item.id, reserved.version.id))?.artifact).toBe(
      definition.artifact
    );
    const capability = 'todos.create';
    const store = await SqliteRunStore.open(db);
    const ceiling = await (
      await SqliteAuthorityCeilingSource.open(db)
    ).ceiling({
      subject: { kind: 'local-owner', ownerId: owner.id },
      workspaceId: 'personal'
    });
    if (!ceiling.ok || !ceiling.facts.localOwnerAuthentication) throw new Error('owner required');
    const principal = {
      tenantId: identity.tenantId,
      workspaceId: 'personal',
      localOwnerAuthentication: ceiling.facts.localOwnerAuthentication,
      subject: { kind: 'user' as const, id: identity.userId },
      source: 'trusted-local' as const,
      delegatedBy: null
    };
    const todoSources = installedTodoSource(
      reserved.item.id,
      () => desktop,
      async () => null
    );
    const bindings = localAppStoreSourceBindings({
      installations,
      adapters: () => [todoSources.source],
      owner: async () => owner,
      withOwnerCommitGuard: (_principal, action) => action()
    });
    const submit = async () => {
      const tool = { capability, capabilityVersion: '1.0.0', plugin: null, operations: [] };
      const pin = (await bindings.resolve(principal, tool))!;
      expect(pin).toHaveLength(1);
      const budget = { maxCalls: 3, maxAttemptsPerCall: 1, runDeadlineMs: 60_000 };
      const binding = buildExecutionBinding({
        principal,
        agent: null,
        model: null,
        skills: [],
        budget,
        tools: [{ ...tool, applicationSources: pin }],
        targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
        compilerVersion: 'execution-binding-compiler/v1'
      });
      const runId = newEntityId();
      await store.submitRun({
        runId,
        taskId: newEntityId(),
        tenantId: identity.tenantId,
        workspaceId: 'personal',
        authority: 'isolated',
        idempotencyKey: runId,
        idempotencyDigest: runId,
        prompt: '',
        tools: [capability],
        budget,
        binding,
        principal,
        history: null,
        executionKind: 'harness',
        approvalMode: 'full_access',
        now: new Date()
      });
      return (await store.getRun(runId))!;
    };
    const original = await submit();
    const update = await desktop.planUpdate(
      owner,
      current.item.id,
      current.source!.versionId,
      ready.installation.controlRevision
    );
    await desktop.commitUpdate(owner, current.item.id, update.id, 'explicit-todo-update');
    const fresh = await submit();
    const originalTool = original.binding!.tools[0]!,
      newTool = fresh.binding!.tools[0]!;
    expect(originalTool.applicationSources![0]!.versionId).toBe(reserved.version.id);
    expect(newTool.applicationSources![0]!.versionId).toBe(current.source!.versionId);
    // Disable publication discovery only; explicit revocation remains the real installation authority.
    const sourceRead = vi
      .spyOn(catalog, 'findSource')
      .mockRejectedValue(new Error('catalog_offline'));
    const versionRead = vi
      .spyOn(catalog, 'getVersion')
      .mockRejectedValue(new Error('catalog_offline'));
    try {
      expect((await todoSources.forRun(original, capability))!.revision.id).toBe(ready.revision.id);
      expect((await todoSources.forRun(fresh, capability))!.revision.id).toBe(
        newTool.applicationSources![0]!.revisionId
      );
      await expect(
        bindings.withCommitGuard(principal, [originalTool], () =>
          service.create(owner.id, { title: '旧运行', commandKey: 'retained-todo' })
        )
      ).resolves.toMatchObject({ title: '旧运行' });
      await expect(
        bindings.withCommitGuard(principal, [originalTool], async () => {}, { newAdmission: true })
      ).rejects.toThrow();
      expect(
        await desktop.admittedTodos('todos.delete', ready.installation.id, ready.revision.id)
      ).toBeNull();
      expect(await desktop.admittedTodos('todos.delete')).not.toBeNull();
      expect(sourceRead).not.toHaveBeenCalled();
      expect(versionRead).not.toHaveBeenCalled();
    } finally {
      sourceRead.mockRestore();
      versionRead.mockRestore();
    }
    await catalog.revokeVersion(
      owner,
      current.item.id,
      reserved.version.id,
      current.item.head.revision
    );
    expect(await todoSources.forRun(original, capability)).toBeNull();
    await expect(
      bindings.withCommitGuard(principal, [originalTool], async () => {})
    ).rejects.toThrow();
    expect(await todoSources.forRun(fresh, capability)).not.toBeNull();
    const active = (await installations.get(owner, ready.installation.id))!;
    await installations.control(owner, active.id, {
      action: 'disable',
      expectedRevision: active.controlRevision,
      idempotencyKey: newEntityId()
    });
    expect(await todoSources.forRun(fresh, capability)).toBeNull();
  } finally {
    await desktop?.dispose();
    await mobile?.dispose();
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
