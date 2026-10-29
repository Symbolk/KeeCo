import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { ComputeHost } from '@keeco/office';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import {
  SqliteProjectFiles,
  SqliteProjects,
  SqliteProjectMaterials
} from '@keeco/plugins/builtin/sessions';
import { pptxEngine } from '@keeco/plugins/builtin/office';
import { projectContextContributor } from '@keeco/execution-plane';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';
import { localProjectContextSource } from '../apps/api/src/local-project-context.js';
import { localDataProjectFiles } from '../apps/api/src/local-data-project-files.js';

let runtime: PersonalLocalRuntime, root: string, folder: string;
let actor: { tenantId: string; userId: string }, sessionId: string, projectId: string;
let headers: Record<string, string>;
let permit = true;
const post = (url: string, payload: object) =>
  runtime.app.inject({ method: 'POST', url, headers, payload });
const readSource = (id = sessionId) =>
  localDataProjectFiles({
    port: {
      files: runtime.runtime.context.localCoding.files,
      target: (who, session) =>
        new SqliteProjectFiles(runtime.runtime.context.sqliteDatabase).target(who, session),
      extract: (name, bytes, signal) =>
        runtime.runtime.context.office.extractFileText(name, bytes, signal)
    },
    actor,
    sessionId: id,
    signal: new AbortController().signal,
    authorize: async () => {
      if (!permit) throw new Error('capability_permission_denied');
    }
  });
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-project-data-')));
  folder = join(root, 'files');
  await mkdir(join(folder, '交流材料'), { recursive: true });
  await writeFile(
    join(folder, '交流材料', '首开.pptx'),
    pptxEngine.create('首开项目主要内容', '').document
  );
  const key = randomBytes(32);
  runtime = await startPersonalLocal(
    configSchema.parse({
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_project_data'
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'project-data-test',
        state: async () => 'available',
        current: async () => ({ keyId: 'project-data-test', key }),
        historical: async () => null,
        close: async () => {},
        chooseProjectDirectory: async () => folder
      }
    }
  );
  const login = await runtime.accounts.localDefault({
    ip: '127.0.0.1',
    userAgent: 'isolated-project-data'
  });
  headers = {
    host: '127.0.0.1',
    origin: 'http://127.0.0.1',
    cookie: `isolated_project_data=${login.login.token}`
  };
  const me = (await runtime.app.inject({ url: '/api/v1/me', headers })).json();
  actor = { tenantId: me.tenantId, userId: me.id };
  const selection = (await post('/api/v1/projects/local-folder/choose', {})).json().selection;
  const result = await post('/api/v1/projects/local-folder/create', {
    name: '外部交流',
    commandKey: 'project-data',
    selectionToken: selection.token
  });
  expect(result.statusCode, result.body).toBe(200);
  projectId = result.json().project.id;
  const session = await runtime.runtime.context.personalLocalSessions.store.createSession({
    sessionId: newEntityId(),
    tenantId: actor.tenantId,
    workspaceId: 'default',
    ownerType: 'human',
    ownerId: actor.userId,
    title: '首开PPT内容',
    now: new Date(),
    management: { commandKey: 'project-data-session', projectId }
  });
  sessionId = session.id;
}, 30000);
afterAll(async () => {
  await runtime?.close();
  if (root) await rm(root, { recursive: true, force: true });
});

it('supplies project context without inlining or reading the folder and keeps shared participants out', async () => {
  const db = runtime.runtime.context.sqliteDatabase;
  const source = localProjectContextSource({
    projects: new SqliteProjects(db),
    files: new SqliteProjectFiles(db),
    materials: new SqliteProjectMaterials(db, runtime.runtime.context.document.store)
  });
  const context = await source(actor, sessionId);
  expect(context).toMatchObject({
    projectId,
    name: '外部交流',
    materials: [],
    files: { storage: 'local-folder', folderRevision: 0 }
  });
  expect(JSON.stringify(context)).not.toContain(folder);
  expect(JSON.stringify(context)).not.toContain('首开.pptx');
  expect(await source({ ...actor, userId: newEntityId() }, sessionId)).toBeNull();
  expect(await source(actor, newEntityId())).toBeNull();
  const contributor = projectContextContributor(source);
  const request = {
    runId: newEntityId(),
    sessionId,
    scope: { tenantId: actor.tenantId, workspaceId: 'default' },
    principal: {
      tenantId: actor.tenantId,
      workspaceId: 'default',
      subject: { kind: 'user' as const, id: actor.userId },
      source: 'http-session' as const,
      delegatedBy: null
    }
  };
  const content = (await contributor.contribute(request))!;
  await contributor.validate!(request, content);
  await db.query('UPDATE projects SET folder_revision=folder_revision+1 WHERE id=?', [projectId]);
  await expect(contributor.validate!(request, content)).rejects.toThrow(
    'project_context_changed_during_assembly'
  );
});

it('discovers a nested real PPTX and parses it without creating or uploading an attachment', async () => {
  const files = runtime.runtime.context.localCoding.files;
  expect((await files.list(actor, projectId)).entries).toContainEqual(
    expect.objectContaining({ name: '交流材料', kind: 'directory' })
  );
  expect((await files.list(actor, projectId, '交流材料')).entries).toContainEqual(
    expect.objectContaining({ name: '首开.pptx', kind: 'file' })
  );
  const data = readSource();
  const result = await data.read('交流材料/首开.pptx');
  expect(result.text).toContain('首开项目主要内容');
  expect(result.source).toMatchObject({
    resource: { owner: 'project-file' },
    extraction: { parserVersion: 'office-inspect-v2' },
    readMode: 'conditional'
  });
  expect(result.source.resource.kind === 'keeco' && result.source.resource.entityId).toMatch(
    /^[0-9a-f-]{14}7[0-9a-f-]{21}$/
  );
  expect(await data.fromSource(result.source)).toEqual(result);
  expect(await readSource(newEntityId()).visible(result.source)).toBe(false);
  await expect(readSource(newEntityId()).fromSource(result.source)).rejects.toThrow(
    'project_session_required'
  );
  permit = false;
  await expect(data.fromSource(result.source)).rejects.toThrow('capability_permission_denied');
  permit = true;
  await writeFile(
    join(folder, '交流材料', '首开.pptx'),
    pptxEngine.create('新的内容', '').document
  );
  await expect(data.fromSource(result.source)).rejects.toThrow('data_source_changed');
  expect((await data.read('交流材料/首开.pptx')).text).toContain('新的内容');
});

it('reuses parsed project bytes while enforcing the current grant on every read', async () => {
  const name = '交流材料/缓存验收.pptx';
  await writeFile(join(folder, name), pptxEngine.create('相同内容只解析一次', '').document);
  // Counts the actual Office worker; it keeps its original implementation.
  const dispatches = vi.spyOn(ComputeHost.prototype, 'run');
  try {
    const data = readSource();
    const first = await data.read(name);
    expect(first.text).toContain('相同内容只解析一次');
    expect(await data.fromSource(first.source)).toEqual(first);
    expect(await readSource().read(name)).toEqual(first);
    expect(dispatches).toHaveBeenCalledTimes(1);
    permit = false;
    await expect(data.fromSource(first.source)).rejects.toThrow('capability_permission_denied');
    expect(dispatches).toHaveBeenCalledTimes(1);
  } finally {
    permit = true;
    dispatches.mockRestore();
  }
});

it('refuses path traversal, symlinks, missing files and a replaced folder binding', async () => {
  await writeFile(join(root, 'outside.txt'), 'private');
  await symlink(join(root, 'outside.txt'), join(folder, 'link.txt'));
  const data = readSource();
  await expect(data.read('../outside.txt')).rejects.toThrow();
  await expect(data.read('link.txt')).rejects.toThrow();
  await expect(data.read('missing.pptx')).rejects.toThrow();
  const result = await data.read('交流材料/首开.pptx');
  await runtime.runtime.context.sqliteDatabase.query(
    'UPDATE projects SET local_path=NULL WHERE id=?',
    [projectId]
  );
  await expect(data.fromSource(result.source)).rejects.toThrow();
});
