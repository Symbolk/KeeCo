import { newEntityId } from '@keeco/ids';
import { expect } from 'vitest';
import type { ProjectActor } from '@keeco/session';
import type { ProjectFileStore } from '@keeco/session/project-files';
import type { ProjectFileToolsPort } from '@keeco/plugins/project-files';

/** Identical observations through the file owner and session-scoped tools on both deployments. */
export async function checkProjectFileStore(
  files: ProjectFileStore,
  tools: ProjectFileToolsPort,
  actor: ProjectActor,
  projectId: string,
  sessionId: string
) {
  const path = 'domain-contract.txt';
  const ctx = { actor, sessionId, path };
  const first = '\uFEFF' + 'a'.repeat(19997) + '\r\n';
  const written = await files.write(actor, projectId, {
    path,
    content: first + '尾页',
    expectedVersion: 0
  });
  // A mutation also reports the lines it changed; the view of the stored file does not carry them.
  expect(written.changes).toEqual({ added: 2, removed: 0 });
  const { changes: _written, ...stored } = written;
  expect(await tools.read({ ...ctx, offset: 0, expectedVersion: written.version })).toMatchObject({
    text: first,
    nextOffset: 20000,
    file: stored
  });
  expect(
    await tools.read({ ...ctx, offset: 20000, expectedVersion: written.version })
  ).toMatchObject({ text: '尾页', nextOffset: null, file: stored });
  expect(
    await tools.read({
      ...ctx,
      lines: { start: 2, count: 1 },
      offset: 0,
      expectedVersion: written.version
    })
  ).toMatchObject({ text: '尾页', offset: 20000, nextOffset: null, file: stored });
  expect(await tools.read({ ...ctx, lines: { start: 3, count: 1 }, offset: 0 })).toMatchObject({
    text: '',
    offset: 20002,
    nextOffset: null
  });
  expect(await tools.glob({ actor, sessionId, pattern: 'domain-*.txt' })).toEqual({
    projectId,
    paths: [path],
    truncated: false
  });
  // A dispatch not issued by the execution ledger must never degrade to an ordinary write.
  await expect(
    tools.write({
      ...ctx,
      expectedVersion: written.version,
      content: 'unauthorized',
      native: {
        kind: 'native-tool',
        runId: newEntityId(),
        runtimeSessionId: newEntityId(),
        writerFence: newEntityId(),
        callId: 'tool:' + newEntityId(),
        attemptId: newEntityId(),
        generation: 1,
        bindingDigest: '0'.repeat(64)
      }
    })
  ).rejects.toThrow(/project_write_(dispatch_unavailable|principal_invalid|dispatch_invalid)/);
  const edited = await tools.edit({
    ...ctx,
    oldString: '尾页',
    newString: '更新',
    replaceAll: false,
    expectedVersion: written.version
  });
  expect(edited.replacements).toBe(1);
  expect(edited.file.changes).toEqual({ added: 1, removed: 1 });
  const { changes: _edited, ...editedView } = edited.file;
  expect(await files.read(actor, projectId, path, 20000, edited.file.version)).toMatchObject({
    text: '更新',
    file: editedView
  });
  await expect(
    tools.write({ ...ctx, expectedVersion: written.version, content: 'stale' })
  ).rejects.toThrow('project_file_version_conflict');
  const removed = await tools.remove({ ...ctx, expectedVersion: edited.file.version });
  expect(removed.lifecycle).toBe('deleted');
  expect(removed.changes).toEqual({ added: 0, removed: 2 });
  await expect(files.read(actor, projectId, path)).rejects.toMatchObject({
    code: 'project_file_not_found'
  });
  const recreated = await tools.write({ ...ctx, expectedVersion: 0, content: '重建' });
  expect(recreated.file.version).toBeGreaterThan(removed.version);
  expect(recreated.file.changes).toEqual({ added: 1, removed: 0 });
  const { changes: _recreated, ...recreatedView } = recreated.file;
  expect(await files.read(actor, projectId, path)).toMatchObject({
    text: '重建',
    file: recreatedView
  });
  await tools.remove({ ...ctx, expectedVersion: recreated.file.version });
}
