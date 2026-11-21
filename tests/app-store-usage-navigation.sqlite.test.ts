import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { sessionPluginHost } from './helpers/session-plugin-host.js';
import { resourceUsageNavigation } from '../apps/api/src/plugin-resource-usage-navigation.js';
import { sessionApplicationGuardOf } from '../apps/api/src/session-application-policy.js';

it('offers navigation only with a live Sessions plugin, the original owner and session membership', async () => {
  const {
    owner,
    database: db,
    store: sessions,
    permissions,
    setEnabled,
    close
  } = await sessionPluginHost();
  try {
    const application = sessionApplicationGuardOf(permissions);
    const navigate = resourceUsageNavigation({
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
    await setEnabled(false);
    expect(await navigate(owner, sessionId)).toBeNull();
    expect(
      await resourceUsageNavigation({
        db,
        sessions,
        application: () => undefined,
        currentOwner: async () => owner
      })(owner, sessionId)
    ).toBeNull();
  } finally {
    await close();
  }
}, 60_000);
