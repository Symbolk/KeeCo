import { DatabaseSync } from 'node:sqlite';
import { mkdir, readFile, readdir, lstat, realpath, writeFile, rename } from 'node:fs/promises';
import { resolve, join, relative, sep, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { newEntityId, isEntityId } from '@keeco/ids';

export const digest = (value) => createHash('sha256').update(value).digest('hex');
export async function jsonFile(path, value) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${newEntityId()}.tmp`;
  await writeFile(temp, JSON.stringify(value, null, 2), { mode: 0o600, flag: 'wx' });
  await rename(temp, path);
}
export async function inside(root, path, { writing = false } = {}) {
  if (
    typeof path !== 'string' ||
    !path ||
    path.includes('\\') ||
    path.startsWith('/') ||
    path.split('/').some((p) => !p || p === '.' || p === '..') ||
    Array.from(path).some((c) => c.charCodeAt(0) < 32)
  )
    throw Error('appweave_invalid_path');
  const base = await realpath(root);
  let current = base;
  for (const part of path.split('/')) {
    current = join(current, part);
    try {
      if ((await lstat(current)).isSymbolicLink()) throw Error('appweave_symlink_denied');
    } catch (error) {
      if (!(writing && error.code === 'ENOENT')) throw error;
    }
  }
  if (!current.startsWith(base + sep)) throw Error('appweave_path_denied');
  return current;
}
export async function inventory(root) {
  const files = [];
  let total = 0;
  async function visit(path, depth) {
    if (depth > 32) throw Error('appweave_nesting_limit');
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const location = join(path, entry.name);
      if (entry.isSymbolicLink()) throw Error('appweave_symlink_denied');
      if (entry.isDirectory()) {
        if (['node_modules', '.git', '.runtime'].includes(entry.name)) continue;
        await visit(location, depth + 1);
      } else if (entry.isFile()) {
        const bytes = await readFile(location);
        total += bytes.length;
        if (total > 64 * 1024 * 1024 || files.length >= 4096)
          throw Error('appweave_artifact_limit');
        files.push({
          path: relative(root, location).split(sep).join('/'),
          size: bytes.length,
          sha256: digest(bytes)
        });
      } else throw Error('appweave_regular_files_required');
    }
  }
  await visit(root, 0);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
export async function openState(root) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(root, 'appweave.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, state TEXT NOT NULL,
      source TEXT NOT NULL, detail TEXT NOT NULL, created_at TEXT NOT NULL,
      invocation_id TEXT UNIQUE NOT NULL
    );`);
  const get = (id) => {
    if (!isEntityId(id)) throw Error('appweave_invalid_task_id');
    const row = db.prepare('SELECT * FROM tasks WHERE id=?').get(id);
    if (!row) throw Error('appweave_task_not_found');
    return { ...row, detail: JSON.parse(row.detail), source: JSON.parse(row.source) };
  };
  return {
    root: resolve(root),
    create(kind, invocationId, source = []) {
      if (typeof invocationId !== 'string' || !invocationId || invocationId.length > 4096)
        throw Error('appweave_invocation_required');
      const previous = db.prepare('SELECT id FROM tasks WHERE invocation_id=?').get(invocationId);
      if (previous) {
        const task = get(previous.id);
        if (task.kind !== kind) throw Error('appweave_invocation_conflict');
        return { ...task, created: false };
      }
      const id = newEntityId();
      db.prepare('INSERT INTO tasks VALUES(?,?,?,?,?,?,?)').run(
        id,
        kind,
        'preparing',
        JSON.stringify(source),
        '{}',
        new Date().toISOString(),
        invocationId
      );
      return { ...get(id), created: true };
    },
    get,
    list() {
      return db
        .prepare('SELECT id,kind,state,created_at FROM tasks ORDER BY created_at DESC LIMIT 100')
        .all();
    },
    update(id, state, detail) {
      get(id);
      db.prepare('UPDATE tasks SET state=?,detail=? WHERE id=?').run(
        state,
        JSON.stringify(detail),
        id
      );
      return get(id);
    },
    directory(id) {
      get(id);
      return join(root, 'tasks', id);
    },
    close() {
      db.close();
    }
  };
}
