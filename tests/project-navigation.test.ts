import { mkdtemp, mkdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterEach, expect, it } from 'vitest';
import type { ProjectView } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import { groupLocalProjectNavigation } from '../apps/api/src/project-navigation.js';
import { registerProjectRoutes } from '../apps/api/src/projects.js';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
const project = (path?: string, extra: Partial<ProjectView> = {}): ProjectView => ({
  id: newEntityId(),
  name: 'existing-project',
  description: '',
  lifecycle: 'active',
  revision: 1,
  sessionCount: 1,
  createdAt: '2026-10-22T00:00:00Z',
  updatedAt: '2026-10-22T00:00:00Z',
  ...(path ? { localFolder: { path } } : {}),
  ...extra
});

it('groups the same directory across sources and symlinks with a stable existing ID', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-navigation-'));
  roots.push(root);
  const directory = join(root, 'project');
  const alias = join(root, 'alias');
  await mkdir(directory);
  await symlink(directory, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const first = project(directory);
  const second = project(undefined, {
    name: 'different name',
    externalAgent: { provider: 'codex', projectPath: alias, resumeSupported: false }
  });
  const result = await groupLocalProjectNavigation([second, first]);
  expect(result.map((entry) => entry.navigationGroupId)).toEqual([first.id, first.id]);
  expect(
    (await groupLocalProjectNavigation([first, second])).map((entry) => entry.navigationGroupId)
  ).toEqual([first.id, first.id]);
  expect(first.navigationGroupId).toBeUndefined();
  expect(result.map((entry) => entry.id)).toEqual([second.id, first.id]);
});

it('keeps same-name projects, missing paths, relative paths, lifecycle and explicit folder overrides separate', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-navigation-'));
  roots.push(root);
  const path = join(root, 'one', 'existing-project');
  const entries = [
    project(path),
    project(join(root, 'two', 'existing-project')),
    project(),
    project(),
    project('relative'),
    project('relative'),
    project(path, { lifecycle: 'archived' }),
    project(join(root, 'override'), {
      externalAgent: { provider: 'codex', projectPath: path, resumeSupported: false }
    })
  ];
  expect(
    (await groupLocalProjectNavigation(entries)).every((entry) => !entry.navigationGroupId)
  ).toBe(true);
  expect(
    (await groupLocalProjectNavigation([entries[0]!, project(path)]))[1]!.navigationGroupId
  ).toBe(entries[0]!.id);
});

it('groups only local responses and never across resource actors', async () => {
  const app = Fastify();
  let local = true;
  const owner = { tenantId: newEntityId(), userId: newEntityId() };
  const other = { tenantId: newEntityId(), userId: newEntityId() };
  const own = [project('/missing/same-directory'), project('/missing/same-directory')];
  const foreign = project('/missing/same-directory');
  app.addHook('onRequest', async (request) => {
    Object.assign(request, {
      resourceActors: [owner, other],
      ...(local
        ? { localActor: owner }
        : { sessionPrincipal: { user: { id: owner.userId, tenantId: owner.tenantId } } })
    });
  });
  registerProjectRoutes(app, {
    projects: {
      list: async (actor: typeof owner) => ({
        available: true,
        projects: actor.userId === owner.userId ? own : [foreign]
      })
    },
    localFolders: {}
  } as Parameters<typeof registerProjectRoutes>[1]);
  try {
    const result = (await app.inject('/api/v1/projects')).json();
    expect(result.projects.filter((entry: ProjectView) => entry.navigationGroupId)).toHaveLength(2);
    expect(
      result.projects.find((entry: ProjectView) => entry.id === foreign.id).navigationGroupId
    ).toBeUndefined();
    local = false;
    expect(
      (await app.inject('/api/v1/projects'))
        .json()
        .projects.every((entry: ProjectView) => !entry.navigationGroupId)
    ).toBe(true);
  } finally {
    await app.close();
  }
});
