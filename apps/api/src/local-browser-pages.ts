import { AsyncLocalStorage } from 'node:async_hooks';
import type { RunStore } from '@keeco/agent-runtime';
import type { InteractionStore, ResourceRecord } from '@keeco/interaction-runtime';
import type { SqliteDatabase } from '@keeco/storage';
import { ClientPortError } from '@keeco/interaction-view';

const webAddress = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
};

const restartable = (resource?: ResourceRecord | null) =>
  resource?.kind === 'browser' &&
  resource.status === 'unavailable' &&
  resource.statusReason === 'local_host_restarted' &&
  resource.launchSpec.launchMode === 'isolated' &&
  !resource.launchSpec.executionNodeId &&
  !resource.launchSpec.attachEndpointId;

/** Run recovery uses governed browser.open. A selected workspace tab can
 * independently recover its saved location through the human launcher. */
export async function openLocalBrowserPages(
  db: SqliteDatabase,
  store: InteractionStore,
  runs: Pick<RunStore, 'getRun'>
) {
  await db.migrate('local-browser-pages', 1, [
    {
      sql: 'CREATE TABLE local_browser_pages(resource_id TEXT PRIMARY KEY, run_id TEXT, url TEXT NOT NULL, replaces TEXT UNIQUE)'
    }
  ]);
  const restoring = new AsyncLocalStorage<{ id: string; fence: bigint }>();
  await db.migrate('local-browser-restores', 1, [
    {
      sql: "CREATE TABLE local_browser_restores(resource_id TEXT PRIMARY KEY REFERENCES local_browser_pages(resource_id), run_id TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','failed','restored')), failure TEXT)"
    }
  ]);

  const checkpoint = async (id: string) =>
    (await db.query('SELECT * FROM local_browser_pages WHERE resource_id=?', [id])).rows[0];
  const replacement = async (id: string) =>
    (await db.query('SELECT resource_id FROM local_browser_pages WHERE replaces=?', [id])).rows[0]
      ?.resource_id;
  const record = async (id: string, runId: string | null, url: unknown, replaces?: string) => {
    const original = restoring.getStore();
    if (original) {
      const source = await store.getResource(original.id);
      if (
        source?.status !== 'unavailable' ||
        source.statusReason !== 'local_host_restarted' ||
        source.fence !== original.fence ||
        !runId ||
        (await runs.getRun(runId))?.status !== 'running'
      )
        throw new Error('browser_restore_cancelled');
      if (!webAddress(url)) throw new Error('browser_restore_address_unavailable');
    }
    if (webAddress(url))
      await db.query(
        'INSERT INTO local_browser_pages(resource_id,run_id,url,replaces) VALUES(?,?,?,?) ON CONFLICT(resource_id) DO UPDATE SET url=excluded.url',
        [id, runId, url, replaces ?? original?.id ?? null]
      );
  };
  return {
    record,
    async location(id: string, url: string) {
      if (webAddress(url))
        await db.query('UPDATE local_browser_pages SET url=? WHERE resource_id=? AND url<>?', [
          url,
          id,
          url
        ]);
    },
    async interrupted(resource: ResourceRecord, runId: string) {
      if (
        resource.kind !== 'browser' ||
        resource.launchSpec.launchMode !== 'isolated' ||
        resource.launchSpec.executionNodeId ||
        resource.launchSpec.attachEndpointId
      )
        return;
      const run = await runs.getRun(runId);
      const sessionId = run?.input.sessionContext?.sessionId;
      if (run?.status !== 'running' || !sessionId) return;
      const pages = await store.listSessionResources({
        sessionId,
        ownerSubjectId: resource.ownerSubjectId
      });
      if (pages.find((page) => page.kind === 'browser')?.id !== resource.id) return;
      if (!(await checkpoint(resource.id))) {
        // Older installations kept the confirmed address in the tool receipt.
        const row = (
          await db.query(
            `SELECT json_extract(receipt,'$.result.value.navigation.url') AS url
          FROM agent_call_correlations WHERE run_id=? AND provider_or_tool='browser.open'
          AND json_extract(receipt,'$.outcome')='succeeded' AND json_extract(receipt,'$.result.value.resourceId')=?`,
            [runId, resource.id]
          )
        ).rows[0];
        await record(resource.id, runId, row?.url);
      }
      const saved = await checkpoint(resource.id);
      if (saved?.run_id === runId && webAddress(saved.url))
        await db.query(
          "INSERT OR IGNORE INTO local_browser_restores(resource_id,run_id,status) VALUES(?,?,'pending')",
          [resource.id, runId]
        );
    },
    async restore(runId: string, open: (resourceId: string, url: string) => Promise<boolean>) {
      const candidate = (
        await db.query(
          "SELECT resource_id FROM local_browser_restores WHERE run_id=? AND status='pending' ORDER BY rowid DESC LIMIT 1",
          [runId]
        )
      ).rows[0];
      const id = candidate && String(candidate.resource_id);
      if (!id) return;
      await db.coordinate(`browser-restore:${id}`, async () => {
        if (await replacement(id)) return;
        const pending = await db.query(
          "SELECT 1 FROM local_browser_restores WHERE resource_id=? AND status='pending'",
          [id]
        );
        if (!pending.rows.length) return;
        const run = await runs.getRun(runId);
        const old = await store.getResource(id);
        if (
          run?.status !== 'running' ||
          !run.input.sessionContext ||
          old?.status !== 'unavailable' ||
          old.statusReason !== 'local_host_restarted'
        )
          return;
        const latest = (
          await store.listSessionResources({
            sessionId: run.input.sessionContext.sessionId,
            ownerSubjectId: old.ownerSubjectId
          })
        ).find((r) => r.kind === 'browser');
        if (latest?.id !== id) return;
        const page = await checkpoint(id);
        if (!page || !webAddress(page.url) || page.run_id !== runId) return;
        try {
          const ok = await restoring.run({ id, fence: old.fence }, () =>
            open(id, String(page.url))
          );
          await db.query(
            'UPDATE local_browser_restores SET status=?,failure=? WHERE resource_id=?',
            [ok ? 'restored' : 'failed', ok ? null : 'open_refused', id]
          );
        } catch (cause) {
          const code =
            cause instanceof Error && /^[a-zA-Z0-9_:-]{1,100}$/.test(cause.message)
              ? cause.message
              : 'open_failed';
          await db.query(
            "UPDATE local_browser_restores SET status='failed', failure=? WHERE resource_id=?",
            [code, id]
          );
        }
      });
    },
    async presentation(id: string, resource?: ResourceRecord) {
      const page = (
        await db.query(
          'SELECT p.*,r.status FROM local_browser_pages p LEFT JOIN local_browser_restores r USING(resource_id) WHERE p.resource_id=?',
          [id]
        )
      ).rows[0];
      const available = restartable(resource ?? (await store.getResource(id)));
      const runId = String(page?.run_id);
      const restoringPage =
        page?.status === 'pending' && (await runs.getRun(runId))?.status === 'running';
      return {
        ...(page?.replaces ? { replacesResourceId: String(page.replaces) } : {}),
        ...(webAddress(page?.url) ? { url: page.url } : {}),
        ...(restoringPage
          ? { recovery: 'opening' as const }
          : page?.status === 'failed'
            ? { recovery: 'failed' as const }
            : available
              ? { recovery: 'available' as const }
              : {})
      };
    },
    async manual<T extends { resourceId: string; url?: string }>(
      id: string,
      owner: string,
      sessionId: string,
      url: string,
      launch: (url: string) => Promise<T>,
      restartOnly = false
    ) {
      return db.coordinate(`browser-restore:${id}`, async () => {
        const resources = await store.listSessionResources({ ownerSubjectId: owner, sessionId });
        const source = resources.find((r) => r.id === id);
        if (!source || source.kind !== 'browser')
          throw new ClientPortError('resource_not_found', '无法访问此网页。');
        if (restartOnly && !restartable(source))
          throw new ClientPortError('view_not_negotiable', '网页状态已改变，请重新查看。');
        const next = await replacement(id);
        const page = next ? resources.find((row) => row.id === next) : undefined;
        if (
          page &&
          page.kind === 'browser' &&
          (['ready', 'active'].includes(page.status) || (restartOnly && restartable(page)))
        ) {
          const saved = await checkpoint(page.id);
          return {
            resourceId: page.id,
            kind: 'browser',
            status: page.status,
            fence: Number(page.fence),
            createdAt: page.createdAt,
            updatedAt: page.updatedAt,
            ...(webAddress(saved?.url) ? { url: saved.url } : {})
          };
        }
        if (!['closed', 'unavailable'].includes(source.status))
          throw new ClientPortError('view_not_negotiable', '网页状态已改变，请重新查看。');
        if (next)
          throw new ClientPortError('view_not_negotiable', '该网页已恢复，请查看最近的网页标签。');
        const saved = await checkpoint(id);
        if (
          saved?.run_id &&
          (
            await db.query(
              "SELECT 1 FROM local_browser_restores WHERE resource_id=? AND status='pending'",
              [id]
            )
          ).rows.length &&
          (await runs.getRun(String(saved.run_id)))?.status === 'running'
        )
          throw new ClientPortError('view_not_negotiable', '任务正在恢复网页。');
        // Older tabs may only have their last URL in the workspace layout.
        const address = restartOnly && webAddress(saved?.url) ? saved.url : url;
        if (!webAddress(address))
          throw new ClientPortError('view_not_negotiable', '无法恢复此网页地址。');
        const resource = await launch(address);
        const committedAddress = webAddress(resource.url) ? resource.url : address;
        await record(resource.resourceId, null, committedAddress, id);
        return { ...resource, url: committedAddress };
      });
    }
  };
}
