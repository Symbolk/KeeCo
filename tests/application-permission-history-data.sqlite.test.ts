import { hostPluginBinding, hostPluginScope, restartHostPlugin } from './helpers/host-plugin.js';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { sessionToolEvidence } from '@keeco/agent-runtime';
import { nativeSessionHistoryContext } from '@keeco/execution-plane';
import { historicalFixture } from './helpers/application-permission-dependencies.js';

it('the production native history root refuses Data without original source proof before text assembly', async () => {
  const f = await historicalFixture();
  try {
    const history = nativeSessionHistoryContext(f.store, f.host.runtime.agentContext);
    await expect(
      history.assemble({
        runId: f.accessRun.id,
        snapshot: f.accessRun.input.sessionContext!,
        tools: []
      })
    ).rejects.toThrow();
  } finally {
    await f.close();
  }
}, 60000);

it.each([
  [false, 'root-metadata'],
  [true, 'root-metadata'],
  [true, 'root-content']
] as const)(
  'the production history root retains original Data receipts after preparation (reprepared=%s, mode=%s)',
  async (reprepared, mode) => {
    const f = await historicalFixture(undefined, true, mode);
    try {
      const declarations = await f.declarations.list(f.owner.ownerId, 'builtin:assistant');
      if (reprepared) {
        const initial = await hostPluginBinding(f.host, 'data');
        expect((await restartHostPlugin(f.host, 'data')).resourceId).not.toBe(initial.resourceId);
      }
      const history = nativeSessionHistoryContext(f.store, f.host.runtime.agentContext);
      const projected = await history.assemble({
        runId: f.accessRun.id,
        snapshot: f.accessRun.input.sessionContext!,
        tools: []
      });
      expect(projected.text).toContain(f.capability);
      await projected.validate();
      expect((await f.store.getRun(f.run.id))!.status).toBe('succeeded');
      expect(await f.declarations.list(f.owner.ownerId, 'builtin:assistant')).toEqual(declarations);
      if (reprepared) {
        const scope = hostPluginScope(f.host, 'data', '本机资料与数据');
        const original = declarations.find((row) => row.capability === f.capability)!.scope;
        expect(await scope.current(f.owner.ownerId, f.capability, original)).toEqual(original);
        expect(await scope.current(f.owner.ownerId, f.capability, original, true)).toBeNull();
        for (const change of [
          { ownerId: newEntityId() },
          { installationId: newEntityId() },
          { revisionId: newEntityId() },
          { versionId: newEntityId() },
          { controlRevision: original.controlRevision + 1 },
          { destination: 'another resource' }
        ])
          expect(
            await scope.current(f.owner.ownerId, f.capability, { ...original, ...change })
          ).toBeNull();
        // Resuming history does not renew a revoked grant, even after a restart.
        await f.rootPermission('data', [f.capability], false);
        await expect(projected.validate()).rejects.toThrow();
        await f.rootPermission('data', [f.capability], true);
        await projected.validate();
      }
    } finally {
      await f.close();
    }
  },
  60000
);

it('the production history root rechecks current Data permission on dispatch and permits restoration', async () => {
  const f = await historicalFixture(undefined, true, 'root-metadata');
  try {
    const history = nativeSessionHistoryContext(f.store, f.host.runtime.agentContext);
    const input = { runId: f.accessRun.id, snapshot: f.accessRun.input.sessionContext!, tools: [] };
    const projected = await history.assemble(input);
    await f.rootPermission('data', [f.capability], false);
    await expect(projected.validate()).rejects.toThrow();
    await expect(history.assemble(input)).rejects.toThrow();
    await f.rootPermission('data', [f.capability], true);
    await projected.validate();
    expect((await history.assemble(input)).text).toBe(projected.text);
  } finally {
    await f.close();
  }
}, 60000);

it('the production history root consumes actual attachment bytes and rejects revoked original file access', async () => {
  const f = await historicalFixture(undefined, true, 'root-content');
  try {
    const history = nativeSessionHistoryContext(f.store, f.host.runtime.agentContext);
    const input = { runId: f.accessRun.id, snapshot: f.accessRun.input.sessionContext!, tools: [] };
    const projected = await history.assemble(input);
    expect(projected.text).toContain('data.addText');
    const value = JSON.parse(f.evidence.result.content);
    expect(value.dataSourceEvidence.sources.length).toBeGreaterThan(0);
    expect(value.dataSourceEvidence.sources[0].source.resource.owner).toBe('artifact');
    await f.rootPermission('files', ['files.read'], false);
    await expect(projected.validate()).rejects.toThrow();
    await f.rootPermission('files', ['files.read'], true);
    await projected.validate();
    expect((await f.store.getRun(f.run.id))!.binding).toEqual(f.run.binding);
  } finally {
    await f.close();
  }
}, 60000);

it.each(['result', 'arguments'] as const)(
  'the production history root traces an actual %s page to its original Data attachment after the direct notice is omitted',
  async (part) => {
    const f = await historicalFixture(undefined, true, 'root-content', part);
    try {
      expect(f.accessRun.input.sessionContext!.sections).toHaveLength(1);
      expect(sessionToolEvidence(f.accessRun.input.sessionContext!.sections)[0]!.tool).toBe(
        'agent.result'
      );
      const history = nativeSessionHistoryContext(f.store, f.host.runtime.agentContext);
      const input = {
        runId: f.accessRun.id,
        snapshot: f.accessRun.input.sessionContext!,
        tools: []
      };
      const projected = await history.assemble(input);
      expect(projected.text).toContain('agent.result');
      expect(f.copyValue).toMatchObject({ part, offset: 1, totalCharacters: expect.any(Number) });
      await f.rootPermission('files', ['files.read'], false);
      await expect(projected.validate()).rejects.toThrow();
      await expect(history.assemble(input)).rejects.toThrow();
      await f.rootPermission('files', ['files.read'], true);
      await projected.validate();
      expect((await history.assemble(input)).text).toBe(projected.text);
    } finally {
      await f.close();
    }
  },
  60000
);

it.each([true, 'twice'] as const)(
  'the production history root refuses an automatic Data summary (%s) after its original file permission is revoked',
  async (automaticSummary) => {
    const f = await historicalFixture(undefined, true, 'root-content', undefined, automaticSummary);
    try {
      const history = nativeSessionHistoryContext(f.store, f.host.runtime.agentContext);
      const input = {
        runId: f.accessRun.id,
        snapshot: f.accessRun.input.sessionContext!,
        tools: []
      };
      const projected = await history.assemble(input);
      expect(projected.text).toContain('Historical Data summary');
      await f.rootPermission('files', ['files.read'], false);
      await expect(projected.validate()).rejects.toThrow();
      await expect(history.assemble(input)).rejects.toThrow();
      await f.rootPermission('files', ['files.read'], true);
      await projected.validate();
      expect((await history.assemble(input)).text).toBe(projected.text);
      expect((await f.store.getRun(f.run.id))!.binding).toEqual(f.run.binding);
    } finally {
      await f.close();
    }
  },
  60000
);
