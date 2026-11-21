import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import process from 'node:process';
import assert from 'node:assert/strict';

export const root = resolve(import.meta.dirname, '../..');
export const ciDirectory = resolve(root, '.local/ci');

export function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

export function relativeFile(directory, file) {
  const path = relative(directory, resolve(directory, file)).replaceAll('\\', '/');
  assert(
    path && path !== '..' && !path.startsWith('../') && !isAbsolute(path),
    `File outside checkout: ${file}`
  );
  return path;
}

export function identity(directory = root) {
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: directory,
    encoding: 'utf8'
  }).trim();
  if (process.env.GITHUB_SHA) assert.equal(sha, process.env.GITHUB_SHA, 'Wrong checkout commit');
  return { sha, runId: process.env.GITHUB_RUN_ID || 'local' };
}

export function assertIdentity(actual, expected = identity()) {
  assert.equal(actual.sha, expected.sha, 'Commit mismatch');
  assert.equal(actual.runId, expected.runId, 'Workflow run mismatch');
}

export function assertFiles(actual, expected, label) {
  assert.equal(new Set(actual).size, actual.length, `${label}: duplicate files`);
  assert.deepEqual([...actual].sort(), [...expected].sort(), `${label}: file coverage mismatch`);
}
