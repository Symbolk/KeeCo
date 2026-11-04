import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteRunStore } from '@keeco/agent-runtime';
import { SqliteSessionStore } from '@keeco/session';
import { HumanDecisions } from '../packages/plugin-platform/src/human-decisions-sqlite.js';
import { ensureTestLocalOwner } from './helpers/local-owner.js';

it('resolves Session human ownership to local-owner decision preferences across reopen', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-decision-owner-'));
  const db = await SqliteDatabase.open(join(root, 'data.sqlite3'));
  try {
    const owner = await ensureTestLocalOwner(db);
    const runs = await SqliteRunStore.open(db);
    const sessions = new SqliteSessionStore(db, {
      bindSessionRun: async () => {
        throw new Error('This persistence test does not execute a model');
      }
    });
    await sessions.initialize();
    const session = await sessions.createSession({
      sessionId: newEntityId(),
      tenantId: owner.tenantId,
      workspaceId: newEntityId(),
      ownerType: 'human',
      ownerId: owner.userId,
      title: 'Office delivery review',
      now: new Date()
    });
    const decisions = new HumanDecisions(db, runs);
    await decisions.initialize();
    expect(await decisions.preferences(session.id)).toEqual({
      completion: 'automatic',
      recovery: 'automatic',
      revision: 0
    });
    const saved = await decisions.setAccountPreferences(owner, {
      completion: 'human',
      recovery: 'human',
      revision: 0
    });
    const reopened = new HumanDecisions(db, runs);
    await reopened.initialize();
    expect(await reopened.preferences(session.id)).toEqual(saved);
    expect(
      (await db.query('SELECT owner_id FROM sessions WHERE id=?', [session.id])).rows[0]?.owner_id
    ).toBe(owner.userId);
    expect(
      (await db.query('SELECT owner_id FROM account_decision_preferences')).rows[0]?.owner_id
    ).toBe(owner.ownerId);
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
