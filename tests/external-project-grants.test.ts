import { mkdtemp, mkdir, realpath, rename, rm } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import Fastify from 'fastify';
import { registerExternalProjectRoutes } from '../apps/api/src/external-projects.js';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage/local';
import { ExternalProjectGrants } from '../packages/plugins/src/builtin/external-agents/project-grants.js';
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});
async function world() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-project-grants-')));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const data = join(root, 'data'),
    project = join(root, 'project');
  await mkdir(data);
  await mkdir(project);
  const db = await SqliteDatabase.open(join(data, 'test.sqlite'));
  cleanup.push(() => db.close());
  const grants = new ExternalProjectGrants(db, data);
  await grants.initialize();
  return { root, data, project, grants, account: newEntityId(), session: newEntityId() };
}
it('requires a human decision, fences provider/account/session, and rechecks revocation', async () => {
  const w = await world();
  const g = await w.grants.propose(w.account, 'zcode', w.project);
  await expect(w.grants.resolve(w.account, 'zcode', g.id, w.session)).rejects.toThrow('revoked');
  await w.grants.decide(w.account, 'zcode', g.id, true);
  await expect(w.grants.resolve(newEntityId(), 'zcode', g.id, w.session)).rejects.toThrow(
    'unavailable'
  );
  await expect(w.grants.resolve(w.account, 'workbuddy', g.id, w.session)).rejects.toThrow(
    'unavailable'
  );
  const access = await w.grants.resolve(w.account, 'zcode', g.id, w.session);
  await expect(w.grants.resolve(w.account, 'zcode', g.id, newEntityId())).rejects.toThrow(
    'revoked'
  );
  await w.grants.decide(w.account, 'zcode', g.id, false);
  await expect(access.validate()).rejects.toThrow('revoked');
  await expect(w.grants.decide(w.account, 'zcode', g.id, true)).rejects.toThrow('expired');
});
it('rejects directory substitution after approval and protected roots', async () => {
  const w = await world();
  for (const path of [homedir(), w.data, w.root, '/Applications'])
    await expect(w.grants.propose(w.account, 'workbuddy', path)).rejects.toThrow('denied');
  const g = await w.grants.propose(w.account, 'workbuddy', w.project);
  await w.grants.decide(w.account, 'workbuddy', g.id, true);
  const a = await w.grants.resolve(w.account, 'workbuddy', g.id, w.session);
  await rename(w.project, join(w.root, 'moved'));
  await mkdir(w.project);
  await expect(a.validate()).rejects.toThrow('changed');
});

it('proposes an imported session directory by owner reference, never a caller supplied path', async () => {
  const w = await world();
  const app = Fastify();
  cleanup.push(() => app.close());
  app.addHook('onRequest', async (request) => {
    request.localActor = {
      accountId: w.account,
      userId: w.account,
      tenantId: w.account
    } as NonNullable<typeof request.localActor>;
  });
  registerExternalProjectRoutes(
    app,
    w.grants,
    async () => {
      throw new Error('picker_must_not_run');
    },
    {
      sources: async (actor, _kind, ids) =>
        actor.userId === w.account && ids[0] === w.session
          ? {
              [w.session]: {
                provider: 'codex',
                projectPath: w.project,
                sessionRef: 'external-reference',
                resumeSupported: true
              }
            }
          : {}
    }
  );
  const choose = (body: object, provider = 'codex') =>
    app.inject({
      method: 'POST',
      url: `/api/v1/external-agents/${provider}/projects/choose`,
      headers: { origin: 'http://localhost:80' },
      payload: body
    });
  expect((await choose({ sessionId: w.session, path: '/forged' })).statusCode).toBe(400);
  expect((await choose({ sessionId: newEntityId() })).statusCode).toBe(409);
  expect((await choose({ sessionId: w.session }, 'workbuddy')).statusCode).toBe(409);
  const result = await choose({ sessionId: w.session });
  expect(result.statusCode).toBe(200);
  expect(result.json().grant).toMatchObject({
    path: w.project,
    provider: 'codex',
    state: 'pending'
  });
  // A deleted native cwd must be diagnosed as missing, not as an outdated host.
  await rm(w.project, { recursive: true });
  const missing = await choose({ sessionId: w.session });
  expect(missing.statusCode).toBe(409);
  expect(missing.json().error).toMatchObject({ code: 'project_directory_missing' });
  expect(missing.json().error.message).toContain('移动或删除');
  const approve = await app.inject({
    method: 'POST',
    url: `/api/v1/external-agents/codex/projects/${result.json().grant.id}/approve`,
    headers: { origin: 'http://localhost:80' },
    payload: {}
  });
  expect(approve.statusCode).toBe(409);
  expect(approve.json().error.code).toBe('project_directory_missing');
  expect((await w.grants.view(w.account, 'codex', result.json().grant.id)).state).toBe('pending');
});
