import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import {
  StandardPluginError,
  type StandardActor,
  type StandardPluginService
} from '@keeco/plugin-platform';
import { isLinKeeMemRegistration } from '@keeco/plugins/builtin/memory/public';
import { McpBoundaryError } from '@keeco/protocol-mcp';
import type { StandardMcpSession } from './standard-mcp-session.js';

// The pinned master reports index incompatibility as a text-only MCP tool error.
const indexRebuildError = z.object({
  content: z.tuple([
    z.object({
      type: z.literal('text'),
      text: z.string().regex(/^ConfigError: .*run explicit reindex$/s)
    })
  ])
});

export type LibrarySource = 'http-session' | 'trusted-local';
export type LibraryCall = (
  name: string,
  args: Record<string, unknown>
) => Promise<Record<string, unknown>>;

export function ownedMemoryLibraryComponent(
  actor: StandardActor,
  {
    installation,
    revision
  }: Pick<Awaited<ReturnType<StandardPluginService['inspect']>>, 'installation' | 'revision'>
) {
  if (
    actor.subjectKind === 'user' &&
    installation.scopeKind === 'user' &&
    installation.scopeId === actor.subjectId &&
    installation.observedState !== 'tombstoned'
  )
    return revision.components.find(
      (c) => c.kind === 'mcp-server' && isLinKeeMemRegistration(revision.packageKey, c.id)
    );
}

export async function authorizeLibraryTools(
  session: StandardMcpSession,
  actor: StandardActor,
  id: string,
  source: LibrarySource,
  operations: string[],
  optional: string[] = []
) {
  const { installation, revision } = await session.service.inspect(actor, id);
  const component = ownedMemoryLibraryComponent(actor, { installation, revision });
  if (!component) throw new StandardPluginError('not_found', 'Library not found');
  const principal = { ...actor, workspaceId: session.workspaceId, source };
  if (optional.length) {
    const ready = (await session.owner.availableComponents(principal)).find(
      (candidate) =>
        candidate.installationId === id &&
        candidate.componentId === component.id &&
        candidate.controlVersion === installation.controlVersion &&
        candidate.packageDigest === revision.digest
    );
    operations = [
      ...operations,
      ...optional.filter((name) => ready?.tools.some((t) => t.name === name))
    ];
  }
  const [tool] = await session
    .compose(
      {
        tenantId: actor.tenantId,
        workspaceId: session.workspaceId,
        subject: { kind: 'user', id: actor.subjectId },
        source,
        delegatedBy: null
      },
      {
        installationId: id,
        controlVersion: installation.controlVersion,
        versionPolicy: 'pinned',
        operations: operations.map((name) => component.id + '#' + name)
      }
    )
    .catch(() => {
      throw new McpBoundaryError('library_unavailable');
    });
  if (!tool) throw new McpBoundaryError('library_unavailable');
  const runId = newEntityId();
  const call = async (name: string, args: Record<string, unknown>) => {
    if (!tool.operations.includes(name)) throw new McpBoundaryError('library_unavailable');
    const { record } = await session.owner.call(
      {
        runId,
        callId: newEntityId(),
        attemptId: newEntityId(),
        generation: 1,
        principal,
        bindingDigest: revision.digest,
        modelIdentifier: null,
        modelCatalogId: null,
        modelSemanticDigest: null,
        agentReleaseId: null,
        tool
      },
      component.id,
      name,
      args
    );
    if (
      name === 'kb_search' &&
      record.state === 'tool-error' &&
      indexRebuildError.safeParse(record.result).success
    )
      throw new McpBoundaryError('library_index_rebuild_required');
    if (record.state !== 'succeeded')
      throw new McpBoundaryError(
        record.state === 'tool-error' ? 'library_read_failed' : 'library_unavailable'
      );
    return z.object({ structuredContent: z.record(z.string(), z.unknown()) }).parse(record.result)
      .structuredContent;
  };
  const approvalDigest = tool.plugin?.provider?.providerRevisionDigest;
  const documentSourceConnection =
    approvalDigest && tool.operations.includes('raw_file_read')
      ? JSON.stringify([
          actor.tenantId,
          actor.subjectId,
          session.workspaceId,
          source,
          id,
          installation.controlVersion,
          revision.digest,
          approvalDigest
        ])
      : undefined;
  return { call, documentSourceConnection };
}

export async function withLibraryOperation<T>(
  call: LibraryCall,
  mode: 'read' | 'write',
  run: (invoke: LibraryCall, profile: unknown) => Promise<T>
) {
  const op = await call('operation_begin', { mode, pin_workspace: false });
  const operation_id = z.string().min(1).parse(op.operation_id);
  try {
    return await run((name, args) => call(name, { ...args, operation_id }), op.profile);
  } finally {
    await call('operation_close', { operation_id });
  }
}
