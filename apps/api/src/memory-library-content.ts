import type { FastifyInstance, FastifyRequest } from 'fastify';
import { authorizeLibraryTools, withLibraryOperation } from './memory-library-tools.js';
import { registerLibraryExperiences } from './memory-library-experiences.js';
import { StandardPluginError, type StandardActor } from '@keeco/plugin-platform';
import { isLinKeeMemRegistration } from '@keeco/plugins/builtin/memory/public';
import {
  libraryReadSchema,
  projectLibraryContent,
  type LibraryRead
} from '@keeco/plugins/builtin/memory/library-content';
import { McpBoundaryError } from '@keeco/protocol-mcp';
import type { StandardMcpSession } from './standard-mcp-session.js';

const commands = {
  graph: 'graph_schema',
  entities: 'graph_search_entities',
  neighbors: 'graph_neighbors',
  memories: 'memory_recall',
  documents: 'kb_list_documents',
  passages: 'kb_search'
} as const;

/** Read owner admission metadata only. Opening the materials catalog never connects to a library. */
export async function browsableMemoryLibraries(
  session: StandardMcpSession | null | undefined,
  actor: StandardActor,
  source: 'http-session' | 'trusted-local'
) {
  const available = new Set<string>();
  if (!session || actor.subjectKind !== 'user') return available;
  const ready = await session.owner.availableComponents({
    ...actor,
    workspaceId: session.workspaceId,
    source
  });
  for (const component of ready) {
    if (!isLinKeeMemRegistration(component.packageKey, component.componentId)) continue;
    const tools = new Set(component.tools.map((tool) => tool.name));
    if (
      tools.has(commands.memories) ||
      (tools.has('operation_begin') &&
        tools.has('operation_close') &&
        [...Object.values(commands), 'skill_list', 'db_query_sql'].some((command) =>
          tools.has(command)
        ))
    )
      available.add(component.installationId);
  }
  return available;
}

export async function readMemoryLibrary(
  session: StandardMcpSession,
  actor: StandardActor,
  id: string,
  read: LibraryRead,
  source: 'http-session' | 'trusted-local'
) {
  const command = commands[read.view];
  const scoped = read.view !== 'memories';
  const operations = scoped ? ['operation_begin', command, 'operation_close'] : [command];
  const call = await authorizeLibraryTools(session, actor, id, source, operations);
  if (read.view === 'memories')
    return projectLibraryContent(read.view, await call(command, { query: read.query, top_k: 20 }));
  return withLibraryOperation(call, 'read', async (invoke) => {
    const args =
      read.view === 'graph' || read.view === 'documents'
        ? {}
        : read.view === 'neighbors'
          ? { entity: read.entity, limit: 30 }
          : {
              query: read.query,
              top_k: 12,
              ...(read.view === 'passages' && read.source
                ? { filters: { source: read.source } }
                : {})
            };
    const result = await invoke(command, args);
    return projectLibraryContent(read.view, result);
  });
}

export function registerMemoryLibraryContent(
  app: FastifyInstance,
  session: StandardMcpSession,
  resolveActor: (request: FastifyRequest) => StandardActor | null | Promise<StandardActor | null>,
  source: 'http-session' | 'trusted-local'
) {
  registerLibraryExperiences(app, session, resolveActor, source);
  app.post<{ Params: { id: string } }>(
    '/api/v1/standard-plugins/mcp-registrations/:id/library-content',
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const actor = await resolveActor(request);
      if (!actor) return reply.code(401).send({ error: { code: 'unauthenticated' } });
      const read = libraryReadSchema.safeParse(request.body);
      if (!read.success) return reply.code(400).send({ error: { code: 'invalid_request' } });
      try {
        return await readMemoryLibrary(session, actor, request.params.id, read.data, source);
      } catch (error) {
        if (
          error instanceof StandardPluginError &&
          ['unauthorized', 'not_found'].includes(error.code)
        )
          return reply.code(404).send({ error: { code: 'library_not_found' } });
        if (error instanceof McpBoundaryError && error.code !== 'library_read_failed')
          return reply.code(409).send({ error: { code: 'library_unavailable' } });
        return reply.code(502).send({ error: { code: 'library_read_failed' } });
      }
    }
  );
}
