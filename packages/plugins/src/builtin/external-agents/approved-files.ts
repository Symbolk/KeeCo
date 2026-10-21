import { newEntityId } from '@keeco/ids';
import type { workspaceFilesFromGrant } from '@keeco/agent-runtime';
import {
  fileSnapshot,
  prepareFilePermission,
  type ExternalFileApprover,
  type ExternalFileApproval
} from './file-permission.js';
import type { ProjectAccess } from './project-grants.js';

/** Shared file executor for native protocol adapters; approval authority stays with KeeCo. */
export function approvedWorkspaceFileIO(
  input: {
    provider: ExternalFileApproval['provider'];
    sessionId: string;
    writable: boolean;
    authorize(): Promise<void>;
    approveFile?: ExternalFileApprover;
    project?: ProjectAccess;
  },
  cwd: string,
  call: { id: string },
  active: AbortSignal,
  files: ReturnType<typeof workspaceFilesFromGrant>,
  approvedFiles = new Map<string, string>()
) {
  let nativeWriteRequests = 0;
  let nativeWrites = Promise.resolve();
  return {
    read: async (path: string, line?: unknown, limit?: unknown) => {
      await input.authorize();
      active.throwIfAborted();
      await fileSnapshot(cwd, path);
      const start = line === undefined ? 1 : Number(line);
      const count = limit === undefined ? 10_000 : Number(limit);
      if (
        !Number.isSafeInteger(start) ||
        start < 1 ||
        !Number.isSafeInteger(count) ||
        count < 1 ||
        count > 10_000
      )
        throw new Error('external_agent_file_preview_limit');
      return files.files.read({
        sessionId: input.sessionId,
        turnId: call.id,
        path,
        ...(line !== undefined || limit !== undefined
          ? { lineRange: { start, end: start + count - 1 } }
          : {})
      }).content;
    },
    write: (path: string, content: string) => {
      if (++nativeWriteRequests > 100)
        return Promise.reject(new Error('external_agent_file_request_limit'));
      // Serialize preview → approval → baseline check → commit. Two
      // concurrent native requests must not both approve the same stale
      // baseline and then overwrite one another.
      const write = nativeWrites.then(async () => {
        if (!input.writable || !input.approveFile)
          throw new Error('external_agent_file_scope_denied');
        await input.authorize();
        active.throwIfAborted();
        const prepared = await prepareFilePermission(cwd, 'Write', { path, content });
        if (!prepared) throw new Error('external_agent_file_scope_denied');
        const requestId = newEntityId();
        const approved = await input.approveFile(
          {
            id: requestId,
            externalCallId: call.id,
            provider: input.provider,
            requestId,
            toolCallId: requestId,
            operation: prepared.content === null ? 'write' : 'edit',
            path: prepared.relativePath,
            workspace: cwd,
            ...(input.project ? { projectGrantId: input.project.id } : {}),
            before: prepared.content,
            after: prepared.after
          },
          active
        );
        await input.authorize();
        active.throwIfAborted();
        if (!approved || !(await prepared.unchanged()))
          throw new Error('external_agent_file_scope_denied');
        if (!approvedFiles.has(prepared.relativePath))
          approvedFiles.set(prepared.relativePath, prepared.digest);
        files.files.write({
          sessionId: input.sessionId,
          turnId: call.id,
          path: prepared.path,
          content: prepared.after
        });
      });
      nativeWrites = write.catch(() => {});
      return write;
    }
  };
}
