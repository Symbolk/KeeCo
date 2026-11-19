import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import type { PeerGrantView } from '@keeco/contracts';
import { createIsolatedPeerHost } from './helpers/peer-host.js';
import { setHostPluginEnabled, hostPluginBinding } from './helpers/host-plugin.js';

it('keeps application and peer session revocation effective across actual TLS requests and host restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-peer-application-'));
  const hosts: Awaited<ReturnType<typeof createIsolatedPeerHost>>[] = [];
  const failures: unknown[] = [];
  try {
    const reader = await createIsolatedPeerHost(root, 'reader');
    hosts.push(reader);
    const owner = await createIsolatedPeerHost(root, 'owner');
    hosts.push(owner);
    const invitation = await owner.command<{ code: string }>('invite');
    const { pairingId } = await reader.command<{ pairingId: string }>('join', {
      code: invitation.code
    });
    await owner.command('decide', { pairingId, approve: true });
    await reader.command('sync', { pairingId });
    const pair = await reader.service.trust.owned(reader.token, pairingId);
    const localOwner = await owner.runtime.owners.current();
    if (!localOwner) throw new Error('Expected original device owner');
    const sessionId = newEntityId();
    await owner.runtime.runtime.context.personalLocalSessions.store.createSession({
      sessionId,
      tenantId: localOwner.tenantId,
      workspaceId: configSchema.parse({}).runtime.workspaceId,
      ownerType: 'human',
      ownerId: localOwner.userId,
      title: 'Private retained peer history',
      now: new Date()
    });
    const grantRead = () =>
      owner.command<PeerGrantView>('grant', {
        pairingId,
        resourceId: pair.peerDeviceId,
        action: 'session.access',
        session: {
          sessionIds: [sessionId],
          actions: ['read', 'control.stop', 'kee.read', 'kee.guide']
        },
        purpose: 'isolated application boundary',
        ttlSeconds: 3600
      });
    let grant = await grantRead();
    const read = () =>
      reader.post('/api/v1/connectors/devices/lan/sessions-request', {
        version: 1,
        pairingId,
        grantId: grant.id,
        targetDeviceId: pair.peerDeviceId,
        sessionId,
        path: `/api/v1/sessions/${sessionId}`,
        method: 'GET',
        query: {}
      });
    const sessions = await hostPluginBinding(owner.runtime, 'sessions');
    const mode = (value: 'allow' | 'deny') =>
      setHostPluginEnabled(owner.runtime, sessions.installationId, value === 'allow');
    const expectRead = async () => {
      const response = await read();
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().status, response.body).toBe(200);
      expect(response.body).toContain('Private retained peer history');
      const directory = await reader.command<{
        groups: { sessions: { id: string; title: string }[] }[];
      }>('sessions-list');
      expect(directory.groups.flatMap((group) => group.sessions)).toEqual([
        expect.objectContaining({ id: sessionId, title: 'Private retained peer history' })
      ]);
    };
    const expectApplicationDenied = async () => {
      const response = await read();
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().status, response.body).toBe(503);
      expect(response.body).not.toContain('Private retained peer history');
      const directory = await reader.command<{ groups: { sessions: unknown[] }[] }>(
        'sessions-list'
      );
      expect(directory.groups.flatMap((group) => group.sessions)).toEqual([]);
    };
    const stop = (controlToken: string, expectedControlRevision: number) =>
      reader.post('/api/v1/connectors/devices/lan/sessions-request', {
        version: 1,
        pairingId,
        grantId: grant.id,
        targetDeviceId: pair.peerDeviceId,
        sessionId,
        path: `/api/v1/sessions/${sessionId}/controls`,
        method: 'POST',
        query: {},
        body: { controlToken, action: 'stop', expectedControlRevision }
      });
    await mode('allow');
    await expectRead();
    const kee = await owner.runtime.app.inject({
      url: '/api/v1/kee/connections/activity',
      headers: owner.headers
    });
    expect(kee.statusCode, kee.body).toBe(200);
    const writeMemory = () =>
      reader.post('/api/v1/connectors/devices/lan/sessions-request', {
        version: 1,
        pairingId,
        grantId: grant.id,
        targetDeviceId: pair.peerDeviceId,
        sessionId,
        path: '/api/v1/sessions/' + sessionId + '/kee/guidance',
        method: 'POST',
        query: {},
        body: {
          identity: kee.json().identity,
          action: 'memory',
          text: '确认入口',
          expectedRevision: 1
        }
      });
    const written = await writeMemory();
    expect(written.json(), written.body).toMatchObject({ status: 200, body: { revision: 2 } });
    expect((await writeMemory()).json().status).toBe(409);
    const incoming = await owner.service.trust.owned(owner.token, pairingId);
    const memoryEvents = await owner.runtime.runtime.context.sqliteDatabase.query(
      "SELECT actor_id,payload FROM session_events WHERE session_id=? AND type='session.memory.updated'",
      [sessionId]
    );
    expect(memoryEvents.rows).toHaveLength(1);
    expect(memoryEvents.rows[0]?.actor_id).toBe(localOwner.userId);
    expect(JSON.parse(String(memoryEvents.rows[0]?.payload))).toMatchObject({
      revision: 2,
      peerAccess: {
        grantId: grant.id,
        revision: grant.revision,
        deviceId: incoming.peerDeviceId,
        pairingId,
        sessionId
      }
    });

    await mode('deny');
    await expectApplicationDenied();
    const stopped = await stop('peer-denied-read-stop', 0);
    expect(stopped.statusCode, stopped.body).toBe(200);
    expect(stopped.json().status, stopped.body).toBe(202);
    const replay = await stop('peer-denied-read-stop', 0);
    expect(replay.json().status, replay.body).toBe(202);
    const stale = await stop('peer-denied-read-stale', 0);
    expect(stale.json().status, stale.body).toBe(409);
    expect(stale.json().body.error.code, stale.body).toBe('control_revision_conflict');
    expect(stale.body).not.toContain('Private retained peer history');
    const revision = stale.json().body.error.controlRevision;
    expect(revision).toBeGreaterThan(0);
    const recovered = await stop('peer-denied-read-recovered', revision);
    expect(recovered.json().status, recovered.body).toBe(202);
    await owner.restart();
    expect((await owner.runtime.owners.current())?.ownerId).toBe(localOwner.ownerId);
    await expectApplicationDenied();
    await mode('allow');
    await expectRead();
    await owner.command('revoke-grant', { pairingId, grantId: grant.id });
    const denied = await read();
    expect(denied.statusCode, denied.body).toBe(403);
    expect(denied.body).not.toContain('Private retained peer history');
    grant = await grantRead();
    await expectRead();
    await reader.restart();
    await expectRead();
    for (const host of hosts) {
      const db = host.runtime.runtime.context.sqliteDatabase;
      expect((await db.query('SELECT count(*) AS n FROM identity_accounts')).rows[0]?.n).toBe(0);
      expect((await db.query('SELECT count(*) AS n FROM agent_runs')).rows[0]?.n).toBe(0);
      expect((await db.query('SELECT count(*) AS n FROM session_inputs')).rows[0]?.n).toBe(0);
    }
    expect(
      (
        await reader.runtime.runtime.context.sqliteDatabase.query(
          'SELECT count(*) AS n FROM sessions'
        )
      ).rows[0]?.n
    ).toBe(0);
    expect(
      (await owner.runtime.runtime.context.sqliteDatabase.query('SELECT id,title FROM sessions'))
        .rows
    ).toEqual([{ id: sessionId, title: 'Private retained peer history' }]);
  } catch (error) {
    failures.push(error);
  } finally {
    const closed = await Promise.allSettled(hosts.reverse().map((host) => host.close()));
    for (const result of closed) if (result.status === 'rejected') failures.push(result.reason);
    await rm(root, { recursive: true, force: true }).catch((error) => {
      failures.push(error);
    });
  }
  if (failures.length) throw new AggregateError(failures, 'Peer application verification failed');
}, 120_000);
