import { mobileNavigationPayloads } from '@keeco/contracts/mobile-native-bridge';
import { ProjectError } from '@keeco/session/portable';
import type { TrustedLocalOwnerView } from './trusted-entries.js';
import type { TrustedSessionStores } from './trusted-session-entries.js';
import { TrustedEntryFailure, type TrustedEntryHandler } from './trusted-engine-core.js';

/** Reuses the desktop SQLite owners, with a live principal on every request. */
export function buildTrustedNavigationEntries(
  stores: () => TrustedSessionStores,
  resolveOwner: () => Promise<TrustedLocalOwnerView | null>
): Map<string, TrustedEntryHandler> {
  const entries = new Map<string, TrustedEntryHandler>();
  for (const operation of Object.keys(
    mobileNavigationPayloads
  ) as (keyof typeof mobileNavigationPayloads)[]) {
    entries.set(operation, async (raw) => {
      const parsed = mobileNavigationPayloads[operation].safeParse(raw ?? null);
      if (!parsed.success)
        throw new TrustedEntryFailure('trusted_payload_invalid', 'invalid navigation request');
      const localOwner = await resolveOwner();
      if (!localOwner?.scope)
        return { ok: false, status: 401, code: 'unauthenticated', message: '请重新打开 KeeCo。' };
      const actor = { tenantId: localOwner.scope.tenantId, userId: localOwner.scope.userId };
      const { projects, sessions } = stores();
      try {
        if (operation === 'project.list')
          return { ...(await projects.list(actor)), localFoldersAvailable: false };
        if (operation === 'project.get') {
          const input = mobileNavigationPayloads['project.get'].parse(raw);
          return { project: await projects.get(actor, input.projectId) };
        }
        if (operation === 'project.create') {
          const input = mobileNavigationPayloads['project.create'].parse(raw);
          return { project: await projects.create(actor, input) };
        }
        if (operation === 'project.sessions') {
          const input = mobileNavigationPayloads['project.sessions'].parse(raw);
          return { sessions: await projects.sessions(actor, input.projectId) };
        }
        if (operation === 'project.sessionPages') {
          const input = mobileNavigationPayloads['project.sessionPages'].parse(raw);
          return { pages: await projects.sessionPages(actor, input.queries) };
        }
        const input = mobileNavigationPayloads['session.search'].parse(raw);
        const needle = input.query.toLocaleLowerCase();
        const items: {
          id: string;
          kind: string;
          category: string;
          title: string;
          excerpt: string;
          location: string;
          href: string;
          updatedAt: string;
          matchedField: string;
        }[] = [];
        let cursor: string | undefined;
        let matched = 0;
        // The existing owner enforces membership and paging for every read.
        do {
          const page = await sessions.listSessions(
            { tenantId: actor.tenantId, workspaceId: 'personal' },
            actor.userId,
            { limit: 100, ...(cursor ? { cursor } : {}) }
          );
          for (const session of page.sessions) {
            if (!session.title.toLocaleLowerCase().includes(needle)) continue;
            if (matched++ < input.offset) continue;
            items.push({
              id: session.id,
              kind: 'session',
              category: 'sessions',
              title: session.title,
              excerpt: '',
              location: '会话',
              href: `/session/${encodeURIComponent(session.id)}`,
              updatedAt: session.updatedAt.toISOString(),
              matchedField: 'title'
            });
            if (items.length > input.limit)
              return { items: items.slice(0, input.limit), unavailable: [], hasMore: true };
          }
          cursor = page.nextCursor ?? undefined;
        } while (cursor);
        return { items, unavailable: [], hasMore: false };
      } catch (error) {
        if (error instanceof ProjectError)
          return {
            ok: false,
            status: error.code === 'project_denied' ? 404 : 409,
            code: error.code,
            message: error.message
          };
        throw error;
      }
    });
  }
  return entries;
}
