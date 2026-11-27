// P25a protocol fixture validation tests.
//
// Proves two things:
//   1. the validator accepts the pristine fixture tree (happy path), and
//   2. the validator actually REJECTS tampered copies — each scenario below
//      mutates a temp copy of tests/fixtures/protocols and expects a non-zero
//      exit with an actionable, specific failure message.
//
// Digest guards and semantic guards are tested SEPARATELY: the semantic
// scenarios re-sync the tampered sample's sha256/bytes in sources.lock.json
// first, so their failures prove the semantic engine rejected the content —
// not that a checksum happened to change. Official artifact bytes are never
// modified in the repo; tampering happens inside os.tmpdir copies only.

import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  appendFileSync,
  unlinkSync,
  symlinkSync
} from 'node:fs';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { describe, expect, it, afterEach } from 'vitest';

import { copyProtocolFixtures } from '../scripts/protocols/copy-protocol-fixtures.js';

const repoRoot = path.resolve(__dirname, '..');
const fixtureRoot = path.join(repoRoot, 'tests', 'fixtures', 'protocols');
const validator = path.join(repoRoot, 'scripts', 'protocols', 'validate-protocol-fixtures.mjs');
const collector = path.join(repoRoot, 'scripts', 'protocols', 'collect-protocol-sources.mjs');

const tempDirs: string[] = [];

function freshCopy(): string {
  const dir = copyProtocolFixtures(fixtureRoot);
  tempDirs.push(dir);
  return dir;
}

function runValidator(root?: string): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [validator, ...(root ? ['--root', root] : [])], {
      encoding: 'utf8'
    });
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const err = error as { status?: number; stdout?: string; stderr?: string };
    return { status: err.status ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
}

function expectRejected(root: string, expectedFragment: string) {
  const result = runValidator(root);
  expect(result.status).not.toBe(0);
  const output = `${result.stdout}\n${result.stderr}`;
  expect(output).toContain(expectedFragment);
}

// Typed JSON navigation for tamper callbacks (no `any`): every mutate
// callback narrows through these two helpers instead of casting.
type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
type JsonObject = { [key: string]: JsonValue };

const asObj = (v: JsonValue | undefined): JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {};

const asArr = (v: JsonValue | undefined): JsonValue[] => (Array.isArray(v) ? v : []);

// Mutate a sample and re-sync its lock digest, so a subsequent rejection can
// only come from the semantic engine, not from a stale checksum.
function tamperSample(root: string, rel: string, mutate: (doc: JsonObject) => void) {
  const file = path.join(root, rel);
  const doc: JsonObject = JSON.parse(readFileSync(file, 'utf8'));
  mutate(doc);
  writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
  const lockPath = path.join(root, 'sources.lock.json');
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  const entry = lock.entries.find((e: { path: string }) => e.path === rel);
  const buf = readFileSync(file);
  entry.sha256 = createHash('sha256').update(buf).digest('hex');
  if (typeof entry.bytes === 'number') entry.bytes = buf.length;
  writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('protocol source collection', () => {
  it.each(['checkout', 'checkout with spaces'])('reads the lock under %s', (name) => {
    const directory = mkdtempSync(path.join(tmpdir(), 'keeco-protocol-collection-'));
    tempDirs.push(directory);
    const checkout = path.join(directory, name);
    const script = path.join(checkout, 'scripts', 'protocols', path.basename(collector));
    const lock = path.join(checkout, 'tests', 'fixtures', 'protocols', 'sources.lock.json');
    const output = path.join(directory, 'output');
    const contents = 'pinned protocol bytes';
    mkdirSync(path.dirname(script), { recursive: true });
    mkdirSync(path.dirname(lock), { recursive: true });
    copyFileSync(collector, script);
    writeFileSync(
      lock,
      JSON.stringify({
        entries: [
          {
            kind: 'official-schema',
            path: 'schema.json',
            origin: { url: `data:text/plain,${encodeURIComponent(contents)}` },
            sha256: createHash('sha256').update(contents).digest('hex')
          }
        ]
      })
    );
    const stdout = execFileSync(process.execPath, [script, '--save', output], {
      cwd: directory,
      encoding: 'utf8'
    });
    expect(stdout).toContain('1/1 sources re-downloaded and digest-verified, 0 failed');
    expect(readFileSync(path.join(output, 'schema.json'), 'utf8')).toBe(contents);
  });
});

describe('protocol fixture validation', () => {
  it('rejects a missing containment fixture symlink in a supplied tree', () => {
    const root = freshCopy();
    unlinkSync(
      path.join(root, 'samples/agent-plugins/packages/escape-plugin/skills/linked-outside')
    );
    expectRejected(root, 'files/missing');
  });

  it('accepts the pristine fixture tree', () => {
    const result = runValidator();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('OK');
    expect(result.stdout).toMatch(/0 failed/);
  });

  it('rejects a byte-tampered official schema (digest guard)', () => {
    const root = freshCopy();
    appendFileSync(path.join(root, 'official/mcp/schema-2026-07-28.json'), '\n');
    expectRejected(root, 'files/digest');
  });

  it('rejects a duplicated lock entry (manifest hygiene)', () => {
    const root = freshCopy();
    const lockPath = path.join(root, 'sources.lock.json');
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    lock.entries.push(JSON.parse(JSON.stringify(lock.entries[0])));
    writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    expectRejected(root, 'manifest/duplicate-path');
  });

  it('rejects a path-traversal entry in the lock manifest', () => {
    const root = freshCopy();
    const lockPath = path.join(root, 'sources.lock.json');
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    lock.entries.push({
      path: '../outside-repo.json',
      kind: 'authored-sample',
      protocol: 'mcp',
      sha256: '0'.repeat(64)
    });
    writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    expectRejected(root, 'manifest/path-safety');
  });

  it('rejects a deleted required official file', () => {
    const root = freshCopy();
    unlinkSync(path.join(root, 'official/acp/meta-v1.json'));
    expectRejected(root, 'files/missing');
  });

  it('rejects a flipped validation expectation (a conforming sample claimed invalid)', () => {
    const root = freshCopy();
    const lockPath = path.join(root, 'sources.lock.json');
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    const entry = lock.entries.find(
      (e: { path: string }) => e.path === 'samples/acp/client-initialize-request.json'
    );
    entry.validations[0].expect = 'invalid';
    writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    expectRejected(root, 'expected invalid, but the official schema accepts the sample');
  });

  it('rejects an unmanifested extra sample file', () => {
    const root = freshCopy();
    writeFileSync(path.join(root, 'samples/acp/unlisted-sample.json'), '{\n  "sneaky": true\n}\n');
    expectRejected(root, 'files/undeclared');
  });

  it('rejects an unknown validation verdict in the lock (no silent ok-branch)', () => {
    const root = freshCopy();
    const lockPath = path.join(root, 'sources.lock.json');
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    const entry = lock.entries.find(
      (e: { path: string }) => e.path === 'samples/acp/client-initialize-request.json'
    );
    entry.validations[0].expect = 'not-a-real-verdict';
    writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    expectRejected(root, 'lock-structure');
  });

  it('rejects an unknown semantic check name in the lock', () => {
    const root = freshCopy();
    const lockPath = path.join(root, 'sources.lock.json');
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    const entry = lock.entries.find(
      (e: { path: string }) => e.path === 'samples/acp/client-initialize-request.json'
    );
    entry.checks[0].name = 'a2a:not-a-check';
    writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    expectRejected(root, 'unknown semantic check');
  });

  it('rejects a validation referencing a non-schema entry', () => {
    const root = freshCopy();
    const lockPath = path.join(root, 'sources.lock.json');
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    const entry = lock.entries.find(
      (e: { path: string }) => e.path === 'samples/acp/client-initialize-request.json'
    );
    entry.validations[0].schema = 'samples/acp/client-initialize-request.json'; // declared and on disk, but not an official-schema entry
    writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    expectRejected(root, 'must reference a declared schema file');
  });
});

describe('protocol semantic checks (digests re-synced, rejections are semantic)', () => {
  it('rejects a Part setting two members of the content oneof', () => {
    const root = freshCopy();
    tamperSample(root, 'samples/a2a/message-send-request.json', (doc) => {
      asObj(asArr(asObj(asObj(doc['params'])['message'])['parts'])[0])['data'] = {
        unexpectedSecondContent: true
      };
    });
    expectRejected(root, 'oneof "content" has multiple members set');
  });

  it('rejects a google.protobuf.Timestamp serialized as an object', () => {
    const root = freshCopy();
    tamperSample(root, 'samples/a2a/tasks-get-response.json', (doc) => {
      // The pristine value is an RFC 3339 STRING; replace it outright with an
      // object. (asObj() on a string yields a throwaway {} — writing through
      // it would silently no-op the tamper and the sample would stay valid.)
      const status = asObj(asObj(doc['result'])['status']);
      status['timestamp'] = { not: 'a timestamp' };
    });
    expectRejected(root, 'google.protobuf.Timestamp must be an RFC 3339 string');
  });

  it('rejects an enum field with a symbol outside the pinned proto enum', () => {
    const root = freshCopy();
    tamperSample(root, 'samples/a2a/message-send-request.json', (doc) => {
      asObj(asObj(doc['params'])['message'])['role'] = 'ROLE_SYSTEM';
    });
    expectRejected(root, 'is not a Role value');
  });

  it('rejects a 0.3-era wire method on the 1.0 binding (era separation, no aliasing)', () => {
    const root = freshCopy();
    // Swap the valid PascalCase method for its 0.3-era slash name, leaving the
    // 1.0 SendMessageRequest body untouched; the digest is re-synced so the
    // rejection can only come from the method-name era rule.
    tamperSample(root, 'samples/a2a/message-send-request.json', (doc) => {
      doc['method'] = 'message/send';
    });
    expectRejected(root, 'pre-1.0 (0.3-era) wire name');
  });

  it('rejects an unknown non-legacy method name just the same', () => {
    const root = freshCopy();
    tamperSample(root, 'samples/a2a/tasks-get-request.json', (doc) => {
      doc['method'] = 'tasks/fetch';
    });
    expectRejected(root, 'is not a service rpc in the pinned A2A proto');
  });

  it('rejects a field provided under both lowerCamelCase and original proto names', () => {
    const root = freshCopy();
    tamperSample(root, 'samples/a2a/message-send-request.json', (doc) => {
      asObj(asObj(doc['params'])['message'])['message_id'] = 'msg-1-alias';
    });
    expectRejected(root, 'provided under both');
  });

  it('rejects a scalar type flip (card version as number)', () => {
    const root = freshCopy();
    tamperSample(root, 'samples/a2a/agent-card.json', (doc) => {
      doc['version'] = 1.0;
    });
    expectRejected(root, 'card.version: expected string');
  });

  it('rejects a proto int32 supplied as a fractional number (historyLength 1.5)', () => {
    const root = freshCopy();
    tamperSample(root, 'samples/a2a/message-send-request.json', (doc) => {
      asObj(asObj(doc['params'])['configuration'])['historyLength'] = 1.5;
    });
    expectRejected(root, 'int32 must be an integer number');
  });

  it('rejects a proto int32 supplied as a JSON array (historyLength [1], no String() coercion)', () => {
    const root = freshCopy();
    tamperSample(root, 'samples/a2a/message-send-request.json', (doc) => {
      asObj(asObj(doc['params'])['configuration'])['historyLength'] = [1];
    });
    expectRejected(root, 'int32 must be an integer number in [-2147483648, 2147483647] (got [1])');
  });

  it('rejects an ACP request id overflowing the int64 format (ajv numeric format enforcement)', () => {
    const root = freshCopy();
    tamperSample(root, 'samples/acp/client-initialize-request.json', (doc) => {
      doc['id'] = 1e30;
    });
    expectRejected(root, 'must match format "int64"');
  });

  it('rejects an A2A response id that is neither string, number nor null', () => {
    const root = freshCopy();
    tamperSample(root, 'samples/a2a/tasks-get-response.json', (doc) => {
      doc['id'] = { bad: true };
    });
    expectRejected(root, 'response id must be a string, a number or null');
  });

  it('rejects a JSON-RPC response carrying both result and error', () => {
    const root = freshCopy();
    tamperSample(root, 'samples/a2a/tasks-get-response.json', (doc) => {
      doc['error'] = { code: -32600, message: 'both present' };
    });
    expectRejected(root, 'result and error are mutually exclusive');
  });

  it('rejects a tampered package tree (directory digest guard over plugin packages)', () => {
    const root = freshCopy();
    mkdirSync(path.join(root, 'samples/agent-plugins/packages/valid-plugin/skills/rogue-skill'), {
      recursive: true
    });
    writeFileSync(
      path.join(root, 'samples/agent-plugins/packages/valid-plugin/skills/rogue-skill/SKILL.md'),
      '# Rogue skill that must never be discovered\n'
    );
    const result = runValidator(root);
    expect(result.status).not.toBe(0);
    const output = `${result.stdout}\n${result.stderr}`;
    // Either the directory digest changed or discovery found the new skill — both must fail.
    expect(output).toMatch(/files\/digest|discovered skills/);
  });
});

describe('lock-only tamper (no sample bytes change; strict two-way expectations)', () => {
  function editLock(root: string, edit: (lock: JsonObject) => void) {
    const lockPath = path.join(root, 'sources.lock.json');
    const lock: JsonObject = JSON.parse(readFileSync(lockPath, 'utf8'));
    edit(lock);
    writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
  }

  function findEntry(lock: JsonObject, rel: string): JsonObject {
    const hit = asArr(lock['entries']).find((e) => asObj(e)['path'] === rel) as
      JsonObject | undefined;
    if (!hit) throw new Error(`lock entry ${rel} not found`);
    return hit;
  }

  it('rejects an expect.mcpServers ghost entry that no real server backs', () => {
    const root = freshCopy();
    editLock(root, (lock) => {
      const entry = findEntry(lock, 'samples/agent-plugins/packages/valid-plugin');
      const check = asObj(asArr(entry['checks'])[0]);
      const expectObj = asObj(check['expect']);
      expectObj['mcpServers'] = { ...asObj(expectObj['mcpServers']), ghost: 'valid' };
    });
    expectRejected(root, 'expected server "ghost" is missing from the sample');
  });

  it('rejects expect.mcpServers emptied while the package still ships an escaping server', () => {
    const root = freshCopy();
    editLock(root, (lock) => {
      const entry = findEntry(lock, 'samples/agent-plugins/packages/escape-plugin');
      asObj(asArr(entry['checks'])[0])['expect'] = {
        ...asObj(asObj(asArr(entry['checks'])[0])['expect']),
        mcpServers: {}
      };
    });
    expectRejected(root, '"escaping-server" is present in the sample but not declared');
  });

  it('rejects a package with mcp.json but no expect.mcpServers declared at all', () => {
    const root = freshCopy();
    editLock(root, (lock) => {
      const entry = findEntry(lock, 'samples/agent-plugins/packages/escape-plugin');
      const expect = { ...asObj(asObj(asArr(entry['checks'])[0])['expect']) };
      delete expect.mcpServers;
      asObj(asArr(entry['checks'])[0])['expect'] = expect;
    });
    expectRejected(root, 'expect.mcpServers is not declared');
  });

  it('rejects an official schema using an unregistered format keyword (format gate)', () => {
    const root = freshCopy();
    const schemaRel = 'official/mcp/schema-2026-07-28.json';
    const file = path.join(root, schemaRel);
    const schema: JsonObject = JSON.parse(readFileSync(file, 'utf8'));
    const props = asObj(asObj(asObj(schema['$defs'])['RequestMetaObject'])['properties']);
    asObj(props['io.modelcontextprotocol/protocolVersion'])['format'] = 'bogus-future-format';
    writeFileSync(file, `${JSON.stringify(schema, null, 2)}\n`);
    // Re-sync the schema digest: the rejection must come from the format
    // gate, not from a stale checksum.
    const lockPath = path.join(root, 'sources.lock.json');
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    const entry = lock.entries.find((e: { path: string }) => e.path === schemaRel);
    const buf = readFileSync(file);
    entry.sha256 = createHash('sha256').update(buf).digest('hex');
    if (typeof entry.bytes === 'number') entry.bytes = buf.length;
    writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    expectRejected(root, 'no validator is registered');
  });
});

describe('read guard (pathological trees fail closed without reading the escape)', () => {
  it('rejects a realpath-escaping official file with zero reads of the escaping target', () => {
    const root = freshCopy();
    const outsideDir = mkdtempSync(path.join(tmpdir(), 'p25a-outside-'));
    tempDirs.push(outsideDir);
    // An exclusive copy of the original meta (no secrets), placed OUTSIDE the
    // fixture root; the fixture entry is replaced by a symlink to it.
    const outsideFile = path.join(outsideDir, 'meta-v1.json');
    writeFileSync(outsideFile, readFileSync(path.join(root, 'official/acp/meta-v1.json')));
    unlinkSync(path.join(root, 'official/acp/meta-v1.json'));
    symlinkSync(outsideFile, path.join(root, 'official/acp/meta-v1.json'));
    // Instrument the child process: every fs.readFileSync is resolved and
    // logged. The assertion is not just "exit non-zero" — the escaping file
    // must never be opened at all.
    const readLog = path.join(outsideDir, 'reads.log');
    const probe = path.join(outsideDir, 'probe.mjs');
    writeFileSync(
      probe,
      `import fs from 'node:fs';\n` +
        `import path from 'node:path';\n` +
        `const log = ${JSON.stringify(readLog)};\n` +
        `const orig = fs.readFileSync;\n` +
        `fs.readFileSync = function patched(p, ...rest) {\n` +
        `  try { fs.appendFileSync(log, path.resolve(typeof p === 'string' ? p : p.href) + '\\n'); } catch {}\n` +
        `  return orig.call(fs, p, ...rest);\n` +
        `};\n`
    );
    let result: { status: number; stdout: string; stderr: string };
    try {
      const stdout = execFileSync(process.execPath, [validator, '--root', root], {
        encoding: 'utf8',
        env: { ...process.env, NODE_OPTIONS: `--import ${pathToFileURL(probe).href}` }
      });
      result = { status: 0, stdout, stderr: '' };
    } catch (error) {
      const err = error as { status?: number; stdout?: string; stderr?: string };
      result = { status: err.status ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
    }
    expect(result.status).not.toBe(0);
    const output = `${result.stdout}\n${result.stderr}`;
    expect(output).toContain('files/read-guard');
    const reads = readFileSync(readLog, 'utf8')
      .split('\n')
      .filter((line) => line.length > 0);
    const escaping = reads.filter((line) => line.startsWith(outsideDir));
    expect(escaping).toEqual([]);
  });
});
