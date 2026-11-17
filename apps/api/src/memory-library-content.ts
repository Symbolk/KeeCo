import type { FastifyInstance, FastifyRequest } from 'fastify';
import { authorizeLibraryTools, withLibraryOperation } from './memory-library-tools.js';
import type { ReserveExperienceId } from './memory-library-experience-ids.js';
import { registerLibraryExperiences } from './memory-library-experiences.js';
import { StandardPluginError, type StandardActor } from '@keeco/plugin-platform';
import { isLinKeeMemRegistration } from '@keeco/plugins/builtin/memory/public';
import {
  libraryReadSchema,
  projectLibraryContent,
  projectLibraryPassages,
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
  if (read.view === 'passages' && read.source) {
    const path = read.source;
    const sources = [path, path.replace('/', '\\')];
    let lookupFailure: unknown;
    if (path.startsWith('uploads/')) {
      // Master uses the remote absolute path for in-place uploads, and a
      // relative path for copied or reindexed documents.
      try {
        const lookup = await authorizeLibraryTools(session, actor, id, source, [
          'operation_begin',
          'kb_list_documents',
          'raw_file_read',
          'operation_close'
        ]);
        const absolute = await withLibraryOperation(lookup, 'read', async (invoke, profile) => {
          const docs = projectLibraryContent('documents', await invoke('kb_list_documents', {}));
          if (docs.view !== 'documents' || !docs.items.some((item) => item.path === path)) return;
          const file = await invoke('raw_file_read', { path, max_chars: 1 });
          // The remote resolver also checks its cwd. Only accept a file in the active profile.
          if (
            typeof file.path === 'string' &&
            typeof profile === 'string' &&
            file.path.replaceAll('\\', '/').endsWith('/data/profiles/' + profile + '/' + path)
          )
            return file.path;
        });
        if (absolute) sources.push(absolute);
      } catch (error) {
        // Search-only grants can still retrieve relative-source records. If
        // that search misses, surface the lookup failure instead of a false empty state.
        if (!(error instanceof McpBoundaryError)) throw error;
        lookupFailure = error;
      }
    }
    return withLibraryOperation(call, 'read', async (invoke) => {
      const hits = projectLibraryPassages(
        await invoke(command, {
          query: read.query,
          top_k: 12,
          filters: { source: { $in: sources } }
        }),
        { path, sources }
      );
      if (!hits.results.length && lookupFailure) throw lookupFailure;
      return hits;
    });
  }
  return withLibraryOperation(call, 'read', async (invoke) => {
    const args =
      read.view === 'graph' || read.view === 'documents'
        ? {}
        : read.view === 'neighbors'
          ? { entity: read.entity, limit: 30 }
          : { query: read.query, top_k: 12 };
    return projectLibraryContent(read.view, await invoke(command, args));
  });
}

export function registerMemoryLibraryContent(
  app: FastifyInstance,
  session: StandardMcpSession,
  resolveActor: (request: FastifyRequest) => StandardActor | null | Promise<StandardActor | null>,
  source: 'http-session' | 'trusted-local',
  reserveExperienceId: ReserveExperienceId
) {
  registerLibraryExperiences(app, session, resolveActor, source, reserveExperienceId);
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
