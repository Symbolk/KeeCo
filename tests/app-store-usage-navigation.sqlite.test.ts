import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteSessionStore } from '@keeco/plugins/builtin/sessions';
import { SqliteRunStore } from '@keeco/agent-runtime';
import {
  CapabilityPermissions,
  SqliteCapabilityPermissionStorage,
  SqliteApplicationPermissionDeclarations
} from '@keeco/execution-plane';
import { ensureTestLocalOwner } from './helpers/local-owner.js';
import { appStoreUsageNavigation } from '../apps/api/src/app-store-usage-navigation.js';
import { sessionApplicationGuardOf } from '../apps/api/src/session-application-policy.js';

it('offers navigation only under the original current owner, session membership and application policy', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-store-usage-navigation-'));
  const db = await SqliteDatabase.open(join(root, 'store.sqlite'));
  try {
    const owner = await ensureTestLocalOwner(db);
    const runs = await SqliteRunStore.open(db);
    const sessions = new SqliteSessionStore(db, {
      bindSessionRun: async () => {
        throw new Error('No execution in read test');
      }
    });
    await sessions.initialize();
    const permissions = new CapabilityPermissions(
      await SqliteCapabilityPermissionStorage.open(db, runs),
      () => [
        {
          id: 'sessions.read',
          capability: 'sessions.read',
          title: '读取会话',
          domain: '会话',
          sideEffect: 'none',
          schema: { type: 'object' },
          registered: true
        }
      ]
    );
    const itemId = newEntityId(),
      policyKey = `application:${itemId}`;
    permissions.attachApplications(
      await SqliteApplicationPermissionDeclarations.open(db, runs, async () => null, {
        ownerId: owner.ownerId,
        itemId,
        domain: 'sessions'
      })
    );
    const application = sessionApplicationGuardOf(permissions);
    const navigate = appStoreUsageNavigation({
      db,
      sessions,
      application: () => application,
      currentOwner: async () => owner
    });
    const sessionId = newEntityId();
    await sessions.createSession({
      tenantId: owner.tenantId,
      workspaceId: 'personal',
      sessionId,
      ownerType: 'human',
      ownerId: owner.userId,
      title: 'private title',
      now: new Date()
    });
    expect(await navigate(owner, sessionId)).toEqual({ sessionId, path: `/session/${sessionId}` });
    expect(await navigate({ ...owner, ownerId: newEntityId() }, sessionId)).toBeNull();
    expect(await navigate(owner, newEntityId())).toBeNull();
    const foreignId = newEntityId();
    await sessions.createSession({
      tenantId: owner.tenantId,
      workspaceId: 'personal',
      sessionId: foreignId,
      ownerType: 'human',
      ownerId: newEntityId(),
      title: 'foreign private title',
      now: new Date()
    });
    expect(await navigate(owner, foreignId)).toBeNull();
    const listMembers = sessions.listMemberships.bind(sessions);
    const pendingRevocation = vi
      .spyOn(sessions, 'listMemberships')
      .mockImplementationOnce(async (...args) => {
        const members = await listMembers(...args);
        await db.query(
          "UPDATE session_memberships SET status='removed' WHERE session_id=? AND principal_id=?",
          [sessionId, owner.userId]
        );
        return members;
      });
    expect(await navigate(owner, sessionId)).toBeNull();
    pendingRevocation.mockRestore();
    await db.query(
      "UPDATE session_memberships SET status='active' WHERE session_id=? AND principal_id=?",
      [sessionId, owner.userId]
    );
    const setting = (await permissions.snapshot(owner.userId, policyKey)).capabilities.find(
      (entry) => entry.id === 'sessions.read'
    )!;
    await permissions.setMode(
      owner.userId,
      {
        capability: 'sessions.read',
        revision: setting.settingsRevision,
        definitionDigest: setting.definitionDigest
      },
      'deny',
      policyKey
    );
    expect(await navigate(owner, sessionId)).toBeNull();
    expect(
      await appStoreUsageNavigation({
        db,
        sessions,
        application: () => undefined,
        currentOwner: async () => owner
      })(owner, sessionId)
    ).toBeNull();
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
