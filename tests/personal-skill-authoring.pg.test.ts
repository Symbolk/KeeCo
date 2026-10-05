import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { AccountParticipationService, PgIdentityStore } from '@keeco/identity';
import { PgSkillStore, SkillService, sha256Digest } from '@keeco/skills';
import { createPool, migrate } from '@keeco/storage';
import { buildApp } from '../apps/api/src/app.js';

const describePg = existsSync('.local/test-database.yaml') ? describe : describe.skip;
const cleanup: (() => Promise<unknown>)[] = [];
const sourceDigest = `sha256:${'a'.repeat(64)}`;
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function database() {
  const loaded = await loadConfig('.local/test-database.yaml');
  if (!loaded.database) throw new Error('Integration database required');
  const schema = `personal_skills_${randomBytes(8).toString('hex')}`;
  const config = { ...loaded.database, schema };
  const pool = createPool(config, () => {});
  cleanup.push(async () => {
    try {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await pool.end();
    }
  });
  return { config, schema, pool };
}

async function world() {
  const db = await database();
  await migrate(db.pool, resolve('migrations'), db.schema);
  const config = configSchema.parse({
    database: db.config,
    logging: { level: 'silent' },
    secrets: { masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' }
  });
  let app = (await buildApp(config)).app;
  cleanup.push(() => app.close());
  async function register(name: string) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: `${name}@example.test`, password: 'personal-skill-password-123' }
    });
    expect(response.statusCode, response.body).toBe(201);
    const raw = response.headers['set-cookie'];
    const cookie = (Array.isArray(raw) ? raw[0]! : raw!).split(';')[0]!;
    const headers = { cookie };
    const me = (await app.inject({ url: '/api/v1/me', headers })).json();
    return { headers, actor: { tenantId: me.tenantId as string, userId: me.id as string } };
  }
  async function removeRoles(userId: string) {
    await db.pool.query('DELETE FROM identity_user_roles WHERE user_id=$1', [userId]);
    await db.pool.query("UPDATE identity_users SET roles='[]'::jsonb WHERE id=$1", [userId]);
  }
  return {
    ...db,
    register,
    removeRoles,
    participation: new AccountParticipationService(db.pool),
    get app() {
      return app;
    },
    async restart() {
      await app.close();
      app = (await buildApp(config)).app;
    }
  };
}

describePg('personal Skill ownership and private authors (PostgreSQL)', () => {
  it('creates a readable instruction revision from the UI payload, with repeat and concurrent requests preserving one project', async () => {
    const w = await world();
    const person = await w.register('instruction-author');
    const payload = {
      name: 'Faithful summary',
      description: 'Session authoring test',
      instruction: '# Summary\n\nUse only the supplied material.'
    };
    const create = (body: unknown = payload) =>
      w.app.inject({
        method: 'POST',
        url: '/api/v1/skill',
        headers: person.headers,
        payload: body as never
      });
    const [first, second] = await Promise.all([create(), create()]);
    expect(first.statusCode, first.body).toBe(201);
    expect(second.statusCode, second.body).toBe(201);
    expect(first.json().id).toBe(second.json().id);
    expect(first.json()).toMatchObject({ latestRevisionStatus: 'ready', latestRevisionNumber: 1 });
    const service = new SkillService(new PgSkillStore(w.pool));
    const instruction = await service.readInstruction(
      person.actor.tenantId,
      first.json().latestRevisionId
    );
    expect(instruction.text).toBe(payload.instruction);
    expect((await create()).json().latestRevisionId).toBe(first.json().latestRevisionId);
    expect(
      (await w.app.inject({ url: '/api/v1/skill', headers: person.headers })).json().data
    ).toHaveLength(1);
    const conflicting = await create({
      ...payload,
      key: first.json().key,
      instruction: '# Different'
    });
    expect(conflicting.statusCode, conflicting.body).toBe(409);
    const invalid = await create({ ...payload, instruction: ' ' });
    expect(invalid.statusCode, invalid.body).toBe(400);
    expect(
      (await w.app.inject({ url: '/api/v1/skill', headers: person.headers })).json().data
    ).toHaveLength(1);
  }, 60_000);

  it('authors, publishes and maintains personal Skills without any directory role', async () => {
    const w = await world();
    const person = await w.register('author');
    const other = await w.register('other');
    await w.removeRoles(person.actor.userId);
    expect(await w.participation.ownsPersonalSpace(person.actor)).toBe(true);
    expect(
      await w.participation.ownsPersonalSpace({ ...person.actor, userId: other.actor.userId })
    ).toBe(false);
    expect((await w.app.inject({ url: '/api/v1/skill' })).statusCode).toBe(401);
    expect(
      (await w.app.inject({ url: '/api/v1/model-providers', headers: person.headers })).statusCode
    ).toBe(403);
    const created = await w.app.inject({
      method: 'POST',
      url: '/api/v1/skill',
      headers: person.headers,
      payload: { key: 'personal.skill', name: 'My Skill', tenantId: other.actor.tenantId }
    });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json().tenantId).toBe(person.actor.tenantId);
    const skillId = created.json().id as string;
    const published = await w.app.inject({
      method: 'POST',
      url: `/api/v1/skill/revisions?id=${skillId}`,
      headers: person.headers,
      payload: {
        manifest: {
          instructionTemplate: 'Personal instruction',
          operations: ['execute'],
          inputSchemaDigest: sourceDigest,
          outputSchemaDigest: sourceDigest
        }
      }
    });
    expect(published.statusCode, published.body).toBe(201);
    const revisionId = published.json().id as string;
    const captured = await w.app.inject({
      method: 'POST',
      url: `/api/v1/skill/revisions/${revisionId}/publication-revisions`,
      headers: person.headers,
      payload: {}
    });
    expect(captured.statusCode, captured.body).toBe(201);
    expect(captured.json().revisionDigest).toMatch(/^sha256:/);
    const asset = await w.app.inject({
      method: 'POST',
      url: '/api/v1/skill/assets',
      headers: { ...person.headers, 'content-type': 'text/markdown' },
      payload: '# Private asset metadata'
    });
    expect(asset.statusCode, asset.body).toBe(201);
    const assetUrl = `/api/v1/skill/assets/detail?digest=${asset.json().contentDigest}`;
    expect((await w.app.inject({ url: assetUrl, headers: person.headers })).statusCode).toBe(200);
    expect((await w.app.inject({ url: assetUrl, headers: other.headers })).statusCode).toBe(404);
    expect(
      (await w.app.inject({ url: '/api/self/v1/skill', headers: person.headers })).json().data
    ).toHaveLength(1);
    expect(
      (await w.app.inject({ url: '/api/v1/skill', headers: other.headers })).json().data
    ).toEqual([]);
    expect(
      (await w.app.inject({ url: `/api/v1/skill/detail?id=${skillId}`, headers: other.headers }))
        .statusCode
    ).toBe(404);
    expect(
      (
        await w.app.inject({
          method: 'POST',
          url: `/api/v1/skill/delete?id=${skillId}`,
          headers: other.headers
        })
      ).statusCode
    ).toBe(404);
    const revoked = await w.app.inject({
      method: 'POST',
      url: `/api/v1/skill/revisions/revocations?id=${revisionId}`,
      headers: person.headers,
      payload: { reasonCode: 'author.withdrawn' }
    });
    expect(revoked.statusCode, revoked.body).toBe(201);
    expect(
      (
        await w.app.inject({
          method: 'POST',
          url: `/api/v1/skill/delete?id=${skillId}`,
          headers: person.headers
        })
      ).statusCode
    ).toBe(204);
    expect(
      (
        await w.app.inject({ url: `/api/v1/skill/detail?id=${skillId}`, headers: person.headers })
      ).json().status
    ).toBe('archived');
    expect(
      (
        await w.pool.query('SELECT * FROM identity_user_roles WHERE user_id=$1', [
          person.actor.userId
        ])
      ).rowCount
    ).toBe(0);
  }, 60_000);

  it('isolates concurrent team authors, ignores spoofed owners, persists across restart and revokes departed members', async () => {
    const w = await world();
    const alice = await w.register('alice');
    const bob = await w.register('bob');
    const outsider = await w.register('outsider');
    await w.removeRoles(bob.actor.userId);
    const createdTeam = await w.app.inject({
      method: 'POST',
      url: '/api/v1/team-spaces',
      headers: alice.headers,
      payload: { name: 'Authors' }
    });
    expect(createdTeam.statusCode, createdTeam.body).toBe(201);
    const team = createdTeam.json();
    const invitation = await w.app.inject({
      method: 'POST',
      url: `/api/v1/team-spaces/${team.id}/invitations`,
      headers: alice.headers,
      payload: {}
    });
    expect(invitation.statusCode, invitation.body).toBe(201);
    const accepted = await w.app.inject({
      method: 'POST',
      url: '/api/v1/team-spaces/invitations/accept',
      headers: bob.headers,
      payload: { token: invitation.json().token }
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    const memberId = accepted.json().contextId as string;
    const owner = { ...alice.headers, 'x-keeco-context': team.contextId as string };
    const member = { ...bob.headers, 'x-keeco-context': memberId };
    expect(await w.participation.ownsPersonalSpace({ tenantId: team.id, userId: memberId })).toBe(
      false
    );
    const skill = await w.app.inject({
      method: 'POST',
      url: '/api/v1/skill',
      headers: owner,
      payload: { key: 'team.skill', name: 'Shared Skill' }
    });
    expect(skill.statusCode, skill.body).toBe(201);
    expect(
      (
        await w.app.inject({
          method: 'POST',
          url: '/api/v1/skill',
          headers: member,
          payload: { key: 'not.authorized', name: 'No shared management' }
        })
      ).statusCode
    ).toBe(403);
    const skillId = skill.json().id as string;
    const url = `/api/v1/skill/draft?skillId=${skillId}`;
    const payload = {
      skillId,
      sourceRef: 'experience:author',
      sourceDigest,
      content: '# Alice private'
    };
    expect(
      (await w.app.inject({ method: 'POST', url: '/api/v1/skill/draft', headers: owner, payload }))
        .statusCode
    ).toBe(200);
    expect(
      (await w.app.inject({ url: `${url}&ownerUserId=${team.contextId}`, headers: member }))
        .statusCode
    ).toBe(404);
    expect(
      (
        await w.app.inject({
          method: 'DELETE',
          url: `${url}&ownerUserId=${team.contextId}`,
          headers: member
        })
      ).statusCode
    ).toBe(404);
    expect(
      (await w.app.inject({ url, headers: { ...outsider.headers, 'x-keeco-context': memberId } }))
        .statusCode
    ).toBe(403);
    expect((await w.app.inject({ url, headers: bob.headers })).statusCode).toBe(404);
    const forged = await w.app.inject({
      method: 'POST',
      url: '/api/self/v1/skill/draft',
      headers: member,
      payload: {
        ...payload,
        content: '# Bob private',
        ownerUserId: team.contextId,
        tenantId: alice.actor.tenantId
      }
    });
    expect(forged.statusCode, forged.body).toBe(200);
    expect((await w.app.inject({ url, headers: owner })).json().content).toBe('# Alice private');
    expect(
      (await w.app.inject({ url: `${url}&ownerUserId=${memberId}`, headers: owner })).json().content
    ).toBe('# Alice private');
    const writes = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        w.app.inject({
          method: 'POST',
          url: '/api/v1/skill/draft',
          headers: i % 2 === 0 ? owner : member,
          payload: { ...payload, content: i % 2 === 0 ? '# Alice concurrent' : '# Bob concurrent' }
        })
      )
    );
    expect(writes.map((response) => response.statusCode)).toEqual(Array(8).fill(200));
    const rows = await w.pool.query(
      'SELECT owner_user_id,content FROM skill_drafts WHERE tenant_id=$1 AND skill_id=$2 ORDER BY owner_user_id',
      [team.id, skillId]
    );
    expect(rows.rowCount).toBe(2);
    expect(rows.rows).toEqual(
      expect.arrayContaining([
        { owner_user_id: team.contextId, content: '# Alice concurrent' },
        { owner_user_id: memberId, content: '# Bob concurrent' }
      ])
    );
    await w.restart();
    expect((await w.app.inject({ url, headers: owner })).json().content).toBe('# Alice concurrent');
    expect(
      (
        await w.app.inject({ url: `/api/self/v1/skill/draft?skillId=${skillId}`, headers: member })
      ).json().content
    ).toBe('# Bob concurrent');
    expect((await w.app.inject({ method: 'DELETE', url, headers: member })).statusCode).toBe(204);
    expect((await w.app.inject({ url, headers: member })).statusCode).toBe(404);
    expect((await w.app.inject({ url, headers: owner })).json().content).toBe('# Alice concurrent');
    const leave = await w.app.inject({
      method: 'POST',
      url: '/api/v1/account/contexts/leave',
      headers: bob.headers,
      payload: { contextId: memberId }
    });
    expect(leave.statusCode, leave.body).toBe(200);
    for (const method of ['GET', 'DELETE', 'POST'] as const) {
      expect(
        (
          await w.app.inject({
            method,
            url,
            headers: member,
            ...(method === 'POST' ? { payload } : {})
          })
        ).statusCode
      ).toBe(403);
    }
    const personal = await w.app.inject({
      method: 'POST',
      url: '/api/v1/skill',
      headers: bob.headers,
      payload: { key: 'still.personal', name: 'Still mine' }
    });
    expect(personal.statusCode, personal.body).toBe(201);
    expect(personal.json().tenantId).toBe(bob.actor.tenantId);
  }, 60_000);

  it('does not infer personal ownership for ambiguous, inactive or unrelated identities', async () => {
    const w = await world();
    const person = await w.register('owner');
    await w.removeRoles(person.actor.userId);
    const contexts = (
      await w.app.inject({ url: '/api/v1/account/contexts', headers: person.headers })
    ).json();
    const identities = new PgIdentityStore(w.pool);
    await identities.createUser({
      id: 'historical-other',
      tenantId: person.actor.tenantId,
      email: 'different@example.test',
      displayName: 'Historical other',
      roles: ['member'],
      passwordHash: 'unused'
    });
    expect(await w.participation.ownsPersonalSpace(person.actor)).toBe(false);
    expect(
      (
        await w.app.inject({
          method: 'POST',
          url: '/api/v1/skill',
          headers: person.headers,
          payload: { key: 'ambiguous', name: 'No inferred owner' }
        })
      ).statusCode
    ).toBe(403);
    await w.pool.query("DELETE FROM identity_users WHERE id='historical-other'");
    expect(await w.participation.ownsPersonalSpace(person.actor)).toBe(true);
    await w.pool.query("UPDATE identity_accounts SET status='disabled' WHERE id=$1", [
      contexts.accountId
    ]);
    expect(await w.participation.ownsPersonalSpace(person.actor)).toBe(false);
    await w.pool.query("UPDATE identity_accounts SET status='active' WHERE id=$1", [
      contexts.accountId
    ]);
    await w.pool.query("UPDATE identity_users SET status='suspended' WHERE id=$1", [
      person.actor.userId
    ]);
    expect(await w.participation.ownsPersonalSpace(person.actor)).toBe(false);
    await w.pool.query("UPDATE identity_users SET status='active' WHERE id=$1", [
      person.actor.userId
    ]);
    await w.pool.query(
      "UPDATE identity_account_memberships SET status='left',left_at=now() WHERE user_id=$1",
      [person.actor.userId]
    );
    expect(await w.participation.ownsPersonalSpace(person.actor)).toBe(false);
  }, 60_000);

  it('upgrades existing drafts without changing authors, bytes, digests or timestamps', async () => {
    const db = await database();
    const directory = await mkdtemp(join(tmpdir(), 'keeco-skill-authors-'));
    cleanup.push(() => rm(directory, { recursive: true, force: true }));
    for (const name of await readdir(resolve('migrations'))) {
      if (/^\d{4}_.*\.sql$/.test(name) && name < '0094')
        await cp(resolve('migrations', name), join(directory, name));
    }
    await migrate(db.pool, directory, db.schema);
    const service = new SkillService(new PgSkillStore(db.pool));
    const skill = await service.createSkill({
      tenantId: 'historical',
      key: 'historical.skill',
      name: 'Existing',
      actor: 'old-author'
    });
    const content = '# Existing private draft';
    const digest = sha256Digest(JSON.stringify(['experience:old', sourceDigest, content]));
    await db.pool.query(
      `INSERT INTO skill_drafts(tenant_id,skill_id,owner_user_id,source_ref,source_digest,content,content_digest,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        'historical',
        skill.id,
        'old-author',
        'experience:old',
        sourceDigest,
        content,
        digest,
        '2026-01-02T03:04:05Z'
      ]
    );
    const before = (await db.pool.query('SELECT * FROM skill_drafts')).rows;
    expect(
      await migrate(db.pool, resolve('migrations'), db.schema, {
        allowUuidV7DataRewrite: true,
        // The head now also crosses the 0154 identity-rename cutover.
        allowRuntimeIdentityRename: true
      })
    ).toContain('0094_skill_draft_authors.sql');
    expect((await db.pool.query('SELECT * FROM skill_drafts')).rows).toEqual(before);
    expect((await service.getDraft('historical', skill.id, 'old-author'))?.contentDigest).toBe(
      digest
    );
    expect(await service.getDraft('historical', skill.id, 'other-author')).toBeNull();
    expect(await service.discardDraft('historical', skill.id, 'other-author')).toBe(false);
    await service.putDraft({
      tenantId: 'historical',
      skillId: skill.id,
      ownerUserId: 'other-author',
      sourceRef: 'conversion:new',
      sourceDigest,
      content: '# New author'
    });
    expect((await service.getDraft('historical', skill.id, 'old-author'))?.contentDigest).toBe(
      digest
    );
    expect(
      (await db.pool.query('SELECT count(*)::int AS count FROM skill_drafts')).rows[0]?.count
    ).toBe(2);
    expect(await migrate(db.pool, resolve('migrations'), db.schema)).toEqual([]);
  }, 60_000);
});
