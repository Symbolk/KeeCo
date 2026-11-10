import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { SqliteDatabase, resolvePersonalDataRoot, ensurePersonalDataLayout } from '@keeco/storage';
import { SqliteLocalOwnerStore } from '@keeco/identity';
import { SecretsAccess } from '@keeco/secrets';
import { SqliteAppStoreCatalog, SqliteAppStoreInstallations } from '@keeco/app-store';
import { SqliteRunStore } from '@keeco/agent-runtime';
import {
  SqliteProjects,
  SqliteSessionStore,
  SqliteRunBindingPort
} from '@keeco/plugins/builtin/sessions';
import {
  createAgendaService,
  createAgendaMeetingPort,
  createSqliteAgendaStore
} from '@keeco/plugins/builtin/meeting-agenda';
import { SecretsAccessOutboundSealer } from '../apps/api/src/outbound-enrollment.js';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { AGENDA_NATIVE_REVISION } from '../packages/plugins/dist/composition/app-store-native-definitions.js';

it('retains actual preexisting owner content after first preparation fails, then permanently manages it and reflects live host loss', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-agenda-retained-')),
    key = randomBytes(32);
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_retained_agenda'
    },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' }
  });
  const options = {
    admissionRuns: true,
    userTerminalHome: join(root, 'home'),
    hostKey: {
      id: 'isolated',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'isolated', key }),
      historical: async () => null,
      close: async () => {}
    }
  };
  const layout = resolvePersonalDataRoot(config.personal!.dataRoot!);
  await ensurePersonalDataLayout(layout);
  let db: SqliteDatabase | undefined = await SqliteDatabase.open(layout.databaseFile);
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  try {
    // Genuine pre-AppStore content: original identity, projects and domain repositories,
    // protected by exactly the same host key the composed service will reopen.
    const owners = await SqliteLocalOwnerStore.open(db, {
      deviceName: 'Isolated retained host',
      sessionTtlMs: 60_000,
      sealer: new SecretsAccessOutboundSealer(new SecretsAccess(options.hostKey))
    });
    const owner = await owners.ensure();
    await SqliteRunStore.open(db);
    const sessions = new SqliteSessionStore(db, new SqliteRunBindingPort(db));
    await sessions.initialize();
    const projects = await SqliteProjects.open(db),
      agendaStore = await createSqliteAgendaStore(db);
    const legacy = createAgendaService({
      store: agendaStore,
      validateAccount: async (id) => {
        if (id !== owner.ownerId) throw new Error('wrong_owner');
      },
      meeting: createAgendaMeetingPort({
        ownerKind: 'local-owner',
        projects,
        sessions,
        actor: async (id) => (id === owner.ownerId ? owner : null),
        workspaceId: config.runtime.workspaceId
      })
    });
    const event = await legacy.createPersonalEvent(owner.ownerId, 'pre-store-content', {
      title: '原有本机日程',
      startsAt: '2026-12-01T10:00:00+08:00',
      endsAt: '2026-12-01T11:00:00+08:00'
    });
    const projectId = await agendaStore.projectId(owner.ownerId);
    expect(projectId).toBeTruthy();
    legacy.dispose();
    await SqliteAppStoreCatalog.open(db);
    await SqliteAppStoreInstallations.open(db);
    await db.query(
      "CREATE TRIGGER isolated_prepare_failure BEFORE INSERT ON store_install_revisions BEGIN SELECT RAISE(ABORT,'isolated_prepare_failure'); END"
    );
    await db.close();
    db = undefined;
    host = await startPersonalLocal(config, options);
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
    expect(boot.owner.ownerId).toBe(owner.ownerId);
    const scope = { kind: 'local-owner' as const, id: owner.ownerId };
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_retained_agenda=${boot.token}`
    };
    const http: { method: string; url: string; status: number }[] = [];
    const get = async (url: string) => {
      const response = await host!.app.inject({ url, headers });
      http.push({ method: 'GET', url, status: response.statusCode });
      return response;
    };
    const post = async (url: string, payload: object) => {
      const response = await host!.app.inject({ method: 'POST', url, headers, payload });
      http.push({ method: 'POST', url, status: response.statusCode });
      return response;
    };
    const store = () => host!.runtime.context.appStore;
    const agenda = await store().catalog.findSource(
      scope,
      'keeco.native-descriptions',
      'agenda',
      AGENDA_NATIVE_REVISION
    );
    expect(agenda?.source).toBeTruthy();
    const installation = async () =>
      (await store().installations.list(scope)).find((item) => item.itemId === agenda!.item.id);
    await expect.poll(async () => (await installation())?.realizationState).toBe('failed');
    const installed = (await installation())!;
    const inventory = () =>
      host!.runtime.context.sqliteDatabase.query(
        "SELECT * FROM store_legacy_migrations WHERE source_key='agenda' AND item_id=?",
        [agenda!.item.id]
      );
    const audit = () =>
      host!.runtime.context.sqliteDatabase.query(
        "SELECT * FROM store_legacy_migration_events WHERE migration_id IN (SELECT id FROM store_legacy_migrations WHERE source_key='agenda' AND item_id=?)",
        [agenda!.item.id]
      );
    const before = await inventory(),
      beforeAudit = await audit();
    expect(before.rows[0]!.phase).toBe('retained');
    expect(JSON.parse(String(before.rows[0]!.facts_json))).toEqual({
      sources: [event.sourceId],
      events: [{ id: event.id, sourceId: event.sourceId }],
      projectId
    });
    for (let i = 0; i < 3; i++) {
      const response = await get('/api/v1/meeting-agenda');
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().events.map((item: { id: string }) => item.id)).toEqual([event.id]);
      expect((await get('/api/v1/meeting-agenda/project')).json().projectId).toBe(projectId);
    }
    expect(await inventory()).toEqual(before);
    expect(await audit()).toEqual(beforeAudit);
    expect(() => host!.runtime.context.meetingAgenda.snapshot(owner.ownerId)).toThrow();
    const policyPath = `/api/v1/app-store/items/${installed.itemId}/permissions`;
    let read = (await get(policyPath))
      .json()
      .capabilities.find((item: { id: string }) => item.id === 'agenda.events.read');
    expect(
      (
        await post(`${policyPath}/mode`, {
          capability: read.id,
          revision: read.settingsRevision,
          definitionDigest: read.definitionDigest,
          mode: 'deny'
        })
      ).statusCode
    ).toBe(200);
    expect((await get('/api/v1/meeting-agenda')).statusCode).toBe(403);
    read = (await get(policyPath))
      .json()
      .capabilities.find((item: { id: string }) => item.id === 'agenda.events.read');
    expect(
      (
        await post(`${policyPath}/mode`, {
          capability: read.id,
          revision: read.settingsRevision,
          definitionDigest: read.definitionDigest,
          mode: 'unset'
        })
      ).statusCode
    ).toBe(200);
    await host.runtime.context.sqliteDatabase.query('DROP TRIGGER isolated_prepare_failure');
    expect(
      (await post(`/api/v1/app-store/items/${installed.itemId}/permissions/recover`, {})).statusCode
    ).toBe(200);
    await expect.poll(async () => (await inventory()).rows[0]!.phase).toBe('managed');
    expect((await get('/api/v1/meeting-agenda')).json().events[0].id).toBe(event.id);
    host.runtime.context.meetingAgenda.dispose();
    expect((await store().management.detail(scope, installed.itemId)).installAvailable).toBe(false);
    const browse = await store().management.browse(scope, { category: 'builtin-app' });
    expect(browse.find((item) => item.item.id === installed.itemId)?.installAvailable).toBe(false);
    expect(
      (await post(`/api/v1/app-store/installations/${installed.id}/open`, {})).statusCode
    ).toBe(503);
    await host.close();
    host = await startPersonalLocal(config, options);
    await expect.poll(async () => !!(await store().agendaHost!.admitted())).toBe(true);
    expect((await store().management.detail(scope, installed.itemId)).installAvailable).toBe(true);
    expect((await get('/api/v1/meeting-agenda')).json().events[0].id).toBe(event.id);
    const current = (await store().installations.get(scope, installed.id))!;
    await store().installations.control(scope, installed.id, {
      action: 'disable',
      expectedRevision: current.controlRevision,
      idempotencyKey: 'retained-final-stop'
    });
    expect((await get('/api/v1/meeting-agenda')).statusCode).toBe(409);
    expect((await inventory()).rows[0]!.phase).toBe('managed');
    expect(
      (await host.runtime.context.sqliteDatabase.query('SELECT id FROM meeting_agenda_events')).rows
    ).toEqual([{ id: event.id }]);
    process.stdout.write(
      JSON.stringify({
        evidence: 'retained-first-preparation',
        ownerId: owner.ownerId,
        eventId: event.id,
        projectId,
        capturedFacts: before.rows[0],
        capturedAuditRows: beforeAudit.rows.length,
        finalPhase: (await inventory()).rows[0]!.phase,
        http
      }) + '\n'
    );
  } finally {
    await host?.close();
    await db?.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
