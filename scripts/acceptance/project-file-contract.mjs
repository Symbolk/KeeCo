// Both clients must be authenticated independently by their host. Operate only in a fresh project.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export async function checkSharedProjectFile(projectId, first, second) {
  const base = '/api/v1/projects/' + projectId + '/files';
  const path = 'contract-note.txt';
  const entry = base + '/entry?path=' + encodeURIComponent(path);
  const write = (client, content, expectedVersion) =>
    client(base + '/write', { path, content, expectedVersion });
  async function ok(response) {
    const { status, data } = await response;
    assert.equal(status, 200, JSON.stringify(data.error));
    return data;
  }
  const digest = (value) => createHash('sha256').update(value).digest('hex');
  const original = '初稿\n';
  const finalText = '桌面修订\n';
  const initial = (await ok(write(first, original, 0))).file;
  assert.equal(initial.path, path);
  assert.equal(initial.version, 1);
  assert.equal(initial.digest, digest(original));
  const read = await ok(second(entry));
  assert.deepEqual(read.file, initial);
  assert.equal(read.text, original);
  const edited = await ok(
    second(base + '/edit', {
      path,
      oldString: '初稿',
      newString: '桌面修订',
      expectedVersion: read.file.version,
      replaceAll: false
    })
  );
  assert.equal(edited.replacements, 1);
  assert.equal(edited.file.version, 2);
  assert.equal(edited.file.digest, digest(finalText));
  const stale = await write(first, 'stale', initial.version);
  assert.equal(stale.status, 409);
  assert.equal(stale.data.error.code, 'project_file_version_conflict');
  const current = await ok(first(entry));
  assert.deepEqual(current.file, edited.file);
  assert.equal(current.text, finalText);
  const found = await ok(first(base + '/search?query=' + encodeURIComponent('修订')));
  assert.ok(found.hits.some((hit) => hit.path === path && hit.line === 1));
  return { entry, file: edited.file, text: finalText };
}
