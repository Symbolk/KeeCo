import assert from 'node:assert/strict';

// Full owner API + real sandbox Git. No mocked status, diff or history.
export async function verifyProjectGit({
  app,
  manager,
  actor,
  projectId,
  email,
  password,
  browser
}) {
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email, password }
  });
  assert.equal(login.statusCode, 200, login.body);
  const cookies = login.headers['set-cookie'];
  const cookie = (Array.isArray(cookies) ? cookies[0] : cookies).split(';')[0];
  const base = `/api/v1/projects/${projectId}`;
  async function request(path, payload, expectedStatus = 200) {
    const response = await app.inject({
      method: payload ? 'POST' : 'GET',
      url: base + path,
      headers: { cookie },
      ...(payload ? { payload } : {})
    });
    assert.equal(response.statusCode, expectedStatus, `${path}: ${response.body}`);
    return response.json();
  }
  const read = (path) => request('/files/entry?path=' + encodeURIComponent(path));
  const write = async (path, content) => {
    const current = await read(path);
    return request('/files/write', { path, content, expectedVersion: current.file.version });
  };
  const diff = (path, staged = false) =>
    request(`/workspace/diff?path=${encodeURIComponent(path)}&staged=${staged}`);
  const stage = async (path) => {
    const result = await manager.withWorkspace(actor, projectId, (session) =>
      session.runCommand(['git', '--literal-pathspecs', 'add', '--', path])
    );
    assert.equal(result.value.exitCode, 0, result.value.stderr.text);
    assert.deepEqual(result.sync.conflicts, []);
  };
  const root = await request('/files');
  assert(root.entries.some((entry) => entry.name === 'src' && entry.kind === 'directory'));
  const folder = await request('/files?prefix=src');
  assert(folder.entries.some((entry) => entry.name === 'main.ts' && entry.kind === 'file'));
  const initial = await request('/workspace'); // materialize + initialize real repository
  assert.equal(initial.status.exitCode, 0, JSON.stringify(initial));
  assert.equal(initial.status.dirtyFiles, 0);
  const baseline = await request('/workspace/log');
  assert.equal(baseline.exitCode, 0);
  assert(baseline.entries[0].includes('KeeCo workspace baseline'));
  console.log('Git acceptance: real baseline and file tree passed');

  const path = 'src/main.ts';
  const original = await read(path);
  const indexed = 'export const greeting = "Saved in index";\n';
  const working = 'export const greeting = "Saved in working tree";\n';
  await write(path, indexed);
  assert.equal((await read(path)).text, indexed);
  await request(
    '/files/write',
    { path, content: 'stale overwrite', expectedVersion: original.file.version },
    409
  );
  assert.equal((await read(path)).text, indexed);
  const unstaged = await diff(path);
  assert.equal(unstaged.exitCode, 0);
  assert(
    unstaged.patch.includes('+export const greeting = "Saved in index";'),
    JSON.stringify(unstaged)
  );
  await stage(path);
  await write(path, working);
  const mixed = await request('/workspace');
  assert(mixed.status.entries.includes('MM src/main.ts'));
  const staged = await diff(path, true);
  assert.equal(staged.exitCode, 0);
  assert(staged.patch.includes('+export const greeting = "Saved in index";'));
  assert(!staged.patch.includes('Saved in working tree'));
  const workDiff = await diff(path);
  assert.equal(workDiff.exitCode, 0);
  assert(workDiff.patch.includes('-export const greeting = "Saved in index";'));
  assert(workDiff.patch.includes('+export const greeting = "Saved in working tree";'));

  // An explicit-path commit must not consume another file's staged changes.
  await write('README.md', '# 项目工作区\n\nStaged documentation change.\n');
  await stage('README.md');
  const commit = await request('/workspace/commit', {
    message: 'Verify workbench edit and save',
    paths: [path]
  });
  assert.equal(commit.committed, true, JSON.stringify(commit));
  assert.match(commit.commit, /^[a-f0-9]{7,40}$/u);
  assert.deepEqual(commit.sync.conflicts, []);
  const log = await request('/workspace/log?path=src%2Fmain.ts');
  assert.equal(log.exitCode, 0);
  assert.equal(log.entries[0], `${commit.commit} Verify workbench edit and save`);
  assert.equal(log.entries.length, baseline.entries.length + 1);
  assert.equal((await diff(path)).patch, '');
  assert.equal((await diff(path, true)).patch, '');
  assert((await diff('README.md', true)).patch.includes('+Staged documentation change.'));
  assert.deepEqual((await request('/workspace')).status.entries, ['M  README.md']);
  console.log(
    JSON.stringify({
      result: 'git-api-passed',
      commit: commit.commit,
      checks: [
        'tree',
        'read',
        'CAS save and conflict',
        'unstaged diff',
        'staged diff',
        'explicit-path commit',
        'history',
        'unrelated staged file preserved'
      ]
    })
  );

  if (browser) {
    await write(path, 'export const greeting = "Ready for browser edit";\n');
    await request('/files/write', {
      path: 'src/untracked.ts',
      content: 'export const untracked = true;\n',
      expectedVersion: 0
    });
    console.log(
      'Browser fixture: README.md staged, src/main.ts unstaged, src/untracked.ts untracked.'
    );
  }
}
