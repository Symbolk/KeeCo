#!/usr/bin/env node
// P25a protocol fixture validation.
//
// Validates tests/fixtures/protocols against tests/fixtures/protocols/sources.lock.json:
//   1. lock manifest hygiene (duplicate paths, unsafe paths, unknown kinds),
//   2. byte-exact digests for every locked file and symlink targets,
//   3. no undeclared / missing files under official/ and samples/,
//   4. JSON Schema validation of authored samples against the pinned official
//      schemas (ajv 2020-12, from the repo's existing devDependencies),
//   5. named semantic checks (Agent Plugins manifest decisions, per-server
//      failure boundaries, package discovery + containment, ACP method names,
//      A2A proto-field conformance and wire version, MCP HTTP envelope
//      consistency and MRTR pairing).
//
// Scope statement: this script proves the pinned fixtures conform (or are
// correctly rejected) per the cited rules. It does NOT prove KeeCo
// implements any protocol at runtime. See docs/migration/protocol-support-matrix.md
// for the implementation status matrix.
//
// MCP / ACP / Agent Plugins samples are validated against the official JSON
// Schema artifacts with ajv (2020-12). Every "format" keyword occurring in
// those schemas is registered with a TYPED descriptor (numeric formats as
// { type: 'number', validate } — a plain function would only ever validate
// strings and silently pass out-of-range numbers like an int64 id of 1e30),
// and a format gate walks the raw schema JSON and fails the run on any
// format with no registered validator, so strict:false cannot hide one.
// A2A has no committed official JSON Schema at the pinned tag, so samples
// are checked against a SUBSET conformance checker derived from the pinned
// a2a.proto. Supported by that checker: message fields, REQUIRED markers,
// proto3 JSON naming (lowerCamelCase or the original name — providing both
// aliases is rejected), oneof member exclusivity, enum symbols or integers,
// scalar types with exact widths (32-bit integers as integer numbers, 64-bit
// integers as numbers or decimal strings range-checked via BigInt, float/
// double as finite numbers or the canonical NaN/Infinity strings — values are
// never coerced through String()/Number()), bytes as base64, repeated fields
// as arrays, the JSON-RPC 2.0 response envelope (id is string/number/null,
// result XOR error, error carries integer code + string message), and the
// well-known types used by the proto (Timestamp as RFC 3339 string, Struct
// as object, Value as any JSON, Empty as {}); unknown google.protobuf.* types
// fail closed. The JSON-RPC method table is exactly the pinned proto's
// service rpc names, spelled PascalCase on the wire (spec §9.1/§9.4):
// pre-1.0 slash names (message/send, tasks/get, ...) are REJECTED, not
// aliased — a 1.0 endpoint accepting both would be a mixed protocol. NOT
// covered (and failing closed if encountered rather than skipped): map field
// value shapes, field types the parser cannot classify, non-JSON-RPC
// bindings (gRPC, HTTP+JSON), field default emission rules. It is a
// regex-derived subset checker, not a protobuf implementation, and is not
// called full protocol conformance.
//
// Usage: node scripts/protocols/validate-protocol-fixtures.mjs [--root <fixtureRoot>]
// The --root flag re-runs the same validation against a copied fixture tree
// (used by tests/protocol-snapshots.test.ts tamper cases).

import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { copyProtocolFixtures } from './copy-protocol-fixtures.ts';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
const Ajv2020 = require('ajv/dist/2020.js').default;

const args = process.argv.slice(2);
let fixtureRoot = path.join(repoRoot, 'tests', 'fixtures', 'protocols');
if (args[0] === '--root') {
  if (!args[1]) {
    fail('--root requires a directory argument');
  }
  fixtureRoot = path.resolve(args[1]);
} else {
  fixtureRoot = copyProtocolFixtures(fixtureRoot);
  process.once('exit', () => fs.rmSync(fixtureRoot, { recursive: true, force: true }));
}

const failures = [];
let passed = 0;

function ok(message) {
  passed += 1;
  if (process.env.P25A_VERBOSE === '1') {
    console.log(`ok   ${message}`);
  }
}

function problem(id, message) {
  failures.push(`${id}: ${message}`);
}

function fail(message) {
  console.error(`validate-protocol-fixtures: ${message}`);
  process.exit(2);
}

const lockPath = path.join(fixtureRoot, 'sources.lock.json');
if (!fs.existsSync(lockPath)) {
  fail(`sources.lock.json not found under ${fixtureRoot}`);
}
const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));

// ---------------------------------------------------------------------------
// 1. Manifest hygiene
// ---------------------------------------------------------------------------

const FILE_KINDS = new Set([
  'official-schema',
  'official-meta',
  'official-proto',
  'authored-sample'
]);
const DIR_KINDS = new Set(['package-directory', 'fixture-directory']);

const seenPaths = new Set();
const entriesByPath = new Map();
// Paths rejected by hygiene or structure validation; later phases must not
// read or validate them (fail first, then skip).
let protoIndex; // populated lazily by parseProto(); declared early so both the structure phase and the dispatch loop reach it
const invalidEntries = new Set();

function isSafeRelPath(rel) {
  if (typeof rel !== 'string' || rel.length === 0) return false;
  if (rel.includes('\\') || rel.includes('\0')) return false;
  if (path.isAbsolute(rel) || rel.startsWith('/')) return false;
  const segments = rel.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return false;
  return true;
}

for (const entry of lock.entries ?? []) {
  if (typeof entry.path !== 'string') {
    problem('manifest/entry-path', `entry without a path: ${JSON.stringify(entry).slice(0, 80)}`);
    continue;
  }
  if (!isSafeRelPath(entry.path)) {
    problem(
      'manifest/path-safety',
      `unsafe relative path "${entry.path}" (absolute, "..", "." or empty segment)`
    );
    invalidEntries.add(entry.path);
    continue;
  }
  if (seenPaths.has(entry.path)) {
    problem('manifest/duplicate-path', `duplicate entry for "${entry.path}"`);
    continue;
  }
  seenPaths.add(entry.path);
  entriesByPath.set(entry.path, entry);
  if (![...FILE_KINDS, ...DIR_KINDS].includes(entry.kind)) {
    problem('manifest/kind', `entry "${entry.path}" has unknown kind "${entry.kind}"`);
  }
  if (typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(entry.sha256)) {
    problem('manifest/digest', `entry "${entry.path}" lacks a valid sha256`);
  }
}
if ((lock.entries ?? []).length === 0) {
  problem('manifest/empty', 'lock manifest declares no entries');
}
for (const required of lock.requiredFiles ?? []) {
  if (!entriesByPath.has(required)) {
    problem(
      'manifest/required-file',
      `required file "${required}" is not declared in the lock manifest`
    );
  }
}

ok(
  `manifest hygiene: ${seenPaths.size} declared entries, ${(lock.requiredFiles ?? []).length} required-file rules`
);

// ---------------------------------------------------------------------------
// 1.5 Lock structure validation (fail closed, before any sample bytes load)
// ---------------------------------------------------------------------------
// The lock is an executable specification: unknown rule names, unknown
// verdicts, or dangling cross-references must fail HERE rather than silently
// fall through an ok-branch later. Entries rejected in this phase are added to
// invalidEntries and skipped by every later loop (no readJson on them).

const VERDICTS = new Set(['valid', 'invalid']);
const MCP_SERVER_REASONS = new Set([
  'schema',
  'containment',
  'cwd-form',
  'url-rules',
  'duplicate-header-case'
]);
const METHOD_DIRECTIONS = new Set(['client-to-agent', 'agent-to-client', 'protocol-level']);
const ENVELOPE_VERDICTS = new Set([
  'accept',
  'reject-header-mismatch',
  'reject-name-mismatch',
  'reject-modern-transport'
]);
const rootReal = fs.realpathSync(fixtureRoot);

function structuralProblem(entry, message) {
  problem('lock-structure', `${entry.path}: ${message}`);
  invalidEntries.add(entry.path);
}

// Cross-references must be safe relative paths, declared in the lock, present
// on disk, and resolve (realpath) inside the fixture root.
function checkLockReference(entry, value, role, options) {
  if (!isSafeRelPath(value)) {
    structuralProblem(entry, `${role} "${value}" is not a safe relative path`);
    return null;
  }
  const declared = entriesByPath.get(value);
  if (!declared) {
    structuralProblem(entry, `${role} "${value}" is not declared in the lock manifest`);
    return null;
  }
  if (options?.filter && !options.filter(declared)) {
    structuralProblem(entry, `${role} "${value}" must reference a ${options.expect}`);
    return null;
  }
  const abs = path.join(fixtureRoot, value);
  if (!fs.existsSync(abs)) {
    structuralProblem(entry, `${role} "${value}" does not exist`);
    return null;
  }
  if (!fs.realpathSync(abs).startsWith(`${rootReal}${path.sep}`)) {
    structuralProblem(entry, `${role} "${value}" resolves outside the fixture root`);
    return null;
  }
  return declared;
}

function checkMcpServerExpectMap(entry, expect, role) {
  if (!expect || typeof expect !== 'object' || Array.isArray(expect)) {
    structuralProblem(entry, `${role} must be an object of server name -> "valid" | [reasons]`);
    return;
  }
  for (const [name, verdict] of Object.entries(expect)) {
    if (verdict === 'valid') continue;
    if (
      !Array.isArray(verdict) ||
      verdict.length === 0 ||
      !verdict.every((r) => MCP_SERVER_REASONS.has(r))
    ) {
      structuralProblem(
        entry,
        `${role}["${name}"] must be "valid" or a non-empty array from [${[...MCP_SERVER_REASONS].join(', ')}]`
      );
    }
  }
}

function checkCheckConfig(entry, check) {
  switch (check.name) {
    case 'agent-plugins:manifest-load-decision':
      if (!['load', 'reject'].includes(check.expect?.decision)) {
        structuralProblem(
          entry,
          'manifest-load-decision expect.decision must be "load" or "reject"'
        );
      }
      if (
        check.expect?.ignoredFields !== undefined &&
        !(
          Array.isArray(check.expect.ignoredFields) &&
          check.expect.ignoredFields.every((f) => typeof f === 'string')
        )
      ) {
        structuralProblem(
          entry,
          'manifest-load-decision expect.ignoredFields must be an array of strings'
        );
      }
      break;
    case 'agent-plugins:mcp-server-entries':
      checkMcpServerExpectMap(entry, check.expect, 'mcp-server-entries expect');
      break;
    case 'agent-plugins:package-inventory': {
      const declared = checkLockReference(entry, check.package, 'package', {
        expect: 'package-directory entry',
        filter: (e) => e.kind === 'package-directory'
      });
      if (!declared) break;
      if (declared && !['load', 'reject'].includes(check.expect?.manifest)) {
        structuralProblem(entry, 'package-inventory expect.manifest must be "load" or "reject"');
      }
      if (
        declared &&
        check.expect.skills !== undefined &&
        !(
          Array.isArray(check.expect.skills) &&
          check.expect.skills.every((s) => typeof s === 'string')
        )
      ) {
        structuralProblem(entry, 'package-inventory expect.skills must be an array of strings');
      }
      if (
        declared &&
        check.expect.skippedSkills !== undefined &&
        !(
          Array.isArray(check.expect.skippedSkills) &&
          check.expect.skippedSkills.every((s) => typeof s === 'string')
        )
      ) {
        structuralProblem(
          entry,
          'package-inventory expect.skippedSkills must be an array of strings'
        );
      }
      if (declared && check.expect.mcpServers !== undefined) {
        checkMcpServerExpectMap(
          entry,
          check.expect.mcpServers,
          'package-inventory expect.mcpServers'
        );
      }
      break;
    }
    case 'acp:method-direction':
      if (!METHOD_DIRECTIONS.has(check.expect)) {
        structuralProblem(
          entry,
          `method-direction expect must be one of [${[...METHOD_DIRECTIONS].join(', ')}]`
        );
      }
      break;
    case 'a2a:wire':
      if (!['card', 'request', 'response'].includes(check.mode)) {
        structuralProblem(entry, 'a2a:wire mode must be "card", "request" or "response"');
        break;
      }
      if (check.mode === 'card') {
        if (!VERDICTS.has(check.protoExpect)) {
          structuralProblem(entry, 'a2a:wire card protoExpect must be "valid" or "invalid"');
        }
        if (
          check.wireVersion !== undefined &&
          !['supported', 'unsupported'].includes(check.wireVersion)
        ) {
          structuralProblem(
            entry,
            'a2a:wire card wireVersion must be "supported" or "unsupported"'
          );
        }
      } else {
        if (!VERDICTS.has(check.expect)) {
          structuralProblem(entry, `a2a:wire ${check.mode} expect must be "valid" or "invalid"`);
        }
        if (check.mode === 'response') {
          const proto = parseProto();
          if (typeof check.resultMessage !== 'string' || !proto.messages.has(check.resultMessage)) {
            structuralProblem(
              entry,
              `a2a:wire response resultMessage "${check.resultMessage}" is not a message in the pinned proto`
            );
          }
        }
      }
      break;
    case 'mcp:http-envelope':
      if (!ENVELOPE_VERDICTS.has(check.expect)) {
        structuralProblem(
          entry,
          `http-envelope expect must be one of [${[...ENVELOPE_VERDICTS].join(', ')}]`
        );
      }
      break;
    case 'mcp:mrtr-roundtrip':
      checkLockReference(entry, check.inputRequired, 'inputRequired');
      break;
    default:
      structuralProblem(entry, `unknown semantic check "${check.name}"`);
  }
}

const KNOWN_CHECK_NAMES = [
  'agent-plugins:manifest-load-decision',
  'agent-plugins:mcp-server-entries',
  'agent-plugins:package-inventory',
  'acp:method-direction',
  'a2a:wire',
  'mcp:http-envelope',
  'mcp:mrtr-roundtrip'
];

for (const entry of lock.entries ?? []) {
  if (invalidEntries.has(entry.path) || !entriesByPath.has(entry.path)) continue; // already rejected in hygiene
  if (DIR_KINDS.has(entry.kind) && entry.validations) {
    structuralProblem(
      entry,
      'directory entries cannot declare JSON Schema validations (nothing to read)'
    );
  }
  for (const v of entry.validations ?? []) {
    if (!isSafeRelPath(v.schema)) {
      structuralProblem(entry, `validation schema "${v.schema}" is not a safe relative path`);
      continue;
    }
    checkLockReference(entry, v.schema, 'validation schema', {
      expect: 'declared schema file',
      filter: (e) => e.kind === 'official-schema'
    });
    if (typeof v.ref !== 'string' || !/^#(\/\S*)?$/.test(v.ref)) {
      structuralProblem(
        entry,
        `validation ref "${v.ref}" must be a local JSON Pointer starting with "#"`
      );
    }
    if (v.at !== undefined && (typeof v.at !== 'string' || !v.at.startsWith('#'))) {
      structuralProblem(entry, `validation at "${v.at}" must be a JSON Pointer starting with "#"`);
    }
    if (!VERDICTS.has(v.expect)) {
      structuralProblem(entry, `validation expect "${v.expect}" must be "valid" or "invalid"`);
    }
  }
  for (const check of entry.checks ?? []) {
    checkCheckConfig(entry, check);
  }
}

let structurePassed = 0;
for (const entry of lock.entries ?? []) {
  if (!invalidEntries.has(entry.path) && entriesByPath.has(entry.path)) structurePassed += 1;
}
ok(
  `lock structure: ${structurePassed} entries usable, ${invalidEntries.size} rejected, ${KNOWN_CHECK_NAMES.length} check names known`
);

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}
import crypto from 'node:crypto';

function walk(dir, base, out) {
  for (const name of fs.readdirSync(dir)) {
    const abs = path.join(dir, name);
    const rel = base === '' ? name : `${base}/${name}`;
    const stat = fs.lstatSync(abs);
    if (stat.isSymbolicLink()) {
      out.push({ rel, type: 'symlink', target: fs.readlinkSync(abs) });
    } else if (stat.isDirectory()) {
      walk(abs, rel, out);
    } else if (stat.isFile()) {
      out.push({ rel, type: 'file' });
    } else {
      out.push({ rel, type: 'other' });
    }
  }
}

const managedRoots = ['official', 'samples'];
const diskFiles = [];
for (const managed of managedRoots) {
  const abs = path.join(fixtureRoot, managed);
  if (!fs.existsSync(abs)) continue;
  walk(abs, managed, diskFiles);
}
const resolvedRoot = fs.realpathSync(fixtureRoot);
for (const item of diskFiles) {
  if (item.type === 'other') {
    problem('tree/entry-type', `${item.rel} is neither file, directory nor symlink`);
  }
  const real = fs.realpathSync(path.join(fixtureRoot, item.rel));
  if (!real.startsWith(`${resolvedRoot}${path.sep}`)) {
    problem('tree/containment', `${item.rel} resolves outside the fixture root`);
  }
}

const diskFilePaths = new Set(diskFiles.filter((f) => f.type === 'file').map((f) => f.rel));
const diskSymlinks = new Map(
  diskFiles.filter((f) => f.type === 'symlink').map((f) => [f.rel, f.target])
);
const declaredDirs = [...entriesByPath.entries()]
  .filter(([, entry]) => DIR_KINDS.has(entry.kind))
  .map(([rel]) => rel);

function isUnderDeclaredDir(rel) {
  return declaredDirs.some((dir) => rel.startsWith(`${dir}/`));
}

// Central read guard: NO file content is read anywhere in this script except
// through guardedReadBytes. Before any read it verifies, in order: safe
// relative path, declaration in the lock (own entry or under a declared
// directory), regular file (symlinks are refused here — they are validated
// structurally, never followed for content), and realpath closure inside the
// fixture root. A refused read records a problem and returns null; callers
// must skip. This is what makes a realpath-escaping replacement of a locked
// file (e.g. official/acp/meta-v1.json) fail without the escaping target
// ever being opened.
function guardedReadBytes(rel, role) {
  const what = role ?? rel;
  if (!isSafeRelPath(rel)) {
    problem('files/read-guard', `${what}: unsafe relative path "${rel}"`);
    return null;
  }
  const abs = path.join(fixtureRoot, rel);
  let stat;
  try {
    stat = fs.lstatSync(abs);
  } catch {
    problem('files/read-guard', `${what}: "${rel}" does not exist`);
    return null;
  }
  if (!stat.isFile()) {
    problem('files/read-guard', `${what}: "${rel}" is not a regular file`);
    return null;
  }
  if (!fs.realpathSync(abs).startsWith(`${rootReal}${path.sep}`)) {
    problem('files/read-guard', `${what}: "${rel}" resolves outside the fixture root`);
    return null;
  }
  if (!entriesByPath.has(rel) && !isUnderDeclaredDir(rel)) {
    problem('files/read-guard', `${what}: "${rel}" is not declared in sources.lock.json`);
    return null;
  }
  return fs.readFileSync(abs);
}

// JSON read via the guard. Returns null when the guard refused the read
// (a problem has already been recorded); throws on unparseable content so
// callers report a JSON error rather than silently skipping.
function readJson(rel, role) {
  const buf = guardedReadBytes(rel, role);
  if (buf === null) return null;
  return JSON.parse(buf.toString('utf8'));
}

for (const [rel, entry] of entriesByPath) {
  const abs = path.join(fixtureRoot, rel);
  if (DIR_KINDS.has(entry.kind)) {
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
      problem('files/missing', `declared directory "${rel}" does not exist`);
      continue;
    }
    const digest = dirDigest(abs, rel);
    if (digest !== entry.sha256) {
      problem(
        'files/digest',
        `directory digest mismatch for "${rel}": expected ${entry.sha256}, got ${digest}`
      );
    } else {
      ok(`digest ${rel}`);
    }
    continue;
  }
  if (
    entry.kind === 'official-schema' ||
    entry.kind === 'official-meta' ||
    entry.kind === 'official-proto'
  ) {
    if (!rel.startsWith('official/')) {
      problem('manifest/kind', `official artifact "${rel}" must live under official/`);
    }
  }
  if (diskSymlinks.has(rel)) {
    if (entry.symlinkTarget !== diskSymlinks.get(rel)) {
      problem(
        'files/symlink',
        `symlink "${rel}" points to "${diskSymlinks.get(rel)}" but the lock declares "${entry.symlinkTarget}"`
      );
    } else if (entry.sha256 !== sha256(Buffer.from(diskSymlinks.get(rel), 'utf8'))) {
      problem(
        'files/symlink',
        `symlink "${rel}": sha256 does not match the hash of the declared target string`
      );
    } else {
      ok(`symlink ${rel} -> ${entry.symlinkTarget}`);
    }
    continue;
  }
  if (!diskFilePaths.has(rel)) {
    problem('files/missing', `declared file "${rel}" does not exist on disk`);
    continue;
  }
  const buf = guardedReadBytes(rel, `digest ${rel}`);
  if (buf === null) continue;
  const digest = sha256(buf);
  if (digest !== entry.sha256) {
    problem(
      'files/digest',
      `sha256 mismatch for "${rel}": expected ${entry.sha256}, got ${digest}`
    );
    continue;
  }
  if (typeof entry.bytes === 'number' && entry.bytes !== buf.length) {
    problem(
      'files/bytes',
      `byte length mismatch for "${rel}": expected ${entry.bytes}, got ${buf.length}`
    );
    continue;
  }
  ok(`digest ${rel}`);
}

for (const rel of diskFilePaths) {
  if (!entriesByPath.has(rel) && !isUnderDeclaredDir(rel)) {
    problem(
      'files/undeclared',
      `file "${rel}" exists under ${managedRoots.join('/')} but is not declared in sources.lock.json`
    );
  }
}
for (const rel of diskSymlinks.keys()) {
  if (!entriesByPath.has(rel) && !isUnderDeclaredDir(rel)) {
    problem(
      'files/undeclared',
      `symlink "${rel}" exists under ${managedRoots.join('/')} but is not declared in sources.lock.json`
    );
  }
}

function dirDigest(abs, baseRel) {
  const names = fs.readdirSync(abs).sort();
  const parts = [];
  for (const name of names) {
    const child = path.join(abs, name);
    const childRel = baseRel === undefined ? name : `${baseRel}/${name}`;
    const stat = fs.lstatSync(child);
    if (stat.isSymbolicLink()) {
      parts.push(`${name} L ${fs.readlinkSync(child)}`);
    } else if (stat.isDirectory()) {
      parts.push(`${name} D ${dirDigest(child, childRel)}`);
    } else {
      // regular-file children are hashed through the read guard as well
      const buf = guardedReadBytes(childRel, `dir-digest ${childRel}`);
      parts.push(`${name} F ${buf === null ? 'unreadable' : sha256(buf)}`);
    }
  }
  return sha256(Buffer.from(parts.join('\n'), 'utf8'));
}

// ---------------------------------------------------------------------------
// 3. JSON Schema validation (ajv 2020-12 against the pinned official schemas)
// ---------------------------------------------------------------------------

const ajv = new Ajv2020({ allErrors: true, strict: false });

// Register a validator for every "format" keyword occurring in the pinned
// official schemas, so no format is silently ignored (ajv otherwise logs
// "unknown format ignored" and skips the constraint). Numeric formats are
// registered with ajv's typed descriptor { type: 'number', validate } — a
// plain function is treated as a STRING format and never runs against
// numbers, which is exactly the false positive this must avoid (an ACP id of
// 1e30 against format "int64" would pass). The typed validators check
// integrality and bit width per proto3/JSON Schema integer semantics.
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function intWidthFormat(min, max) {
  return {
    type: 'number',
    validate: (v) => Number.isInteger(v) && v >= min && v <= max
  };
}

// 64-bit widths use BigInt bounds so the limits themselves are exact; the
// candidate number is integral (checked first), so BigInt(v) is lossless.
function int64WidthFormat(min, max) {
  return {
    type: 'number',
    validate: (v) => Number.isInteger(v) && BigInt(v) >= min && BigInt(v) <= max
  };
}

const FORMAT_VALIDATORS = {
  byte: {
    type: 'string',
    validate: (v) => BASE64.test(v)
  },
  uri: {
    type: 'string',
    validate: (v) => {
      if (/\s/.test(v)) return false;
      try {
        return new URL(v).protocol !== ':';
      } catch {
        return false;
      }
    }
  },
  'uri-template': {
    type: 'string',
    validate: (v) => !/\s/.test(v) && /^[^{}]*(\{[^{}]+\}[^{}]*)*$/.test(v)
  },
  int32: intWidthFormat(-2147483648, 2147483647),
  uint32: intWidthFormat(0, 4294967295),
  uint16: intWidthFormat(0, 65535),
  // int64/uint64 as JSON numbers: anything outside the 64-bit band (e.g. an
  // ACP id of 1e30) is rejected exactly; fractional values fail
  // Number.isInteger. String ids are a separate schema branch (type string)
  // and are not subject to a numeric format.
  int64: int64WidthFormat(-9223372036854775808n, 9223372036854775807n),
  uint64: int64WidthFormat(0n, 18446744073709551615n),
  double: {
    type: 'number',
    validate: (v) => typeof v === 'number' && Number.isFinite(v)
  }
};
for (const [name, descriptor] of Object.entries(FORMAT_VALIDATORS)) {
  ajv.addFormat(name, descriptor);
}

// Format gate: strict:false would make ajv ignore formats it does not know,
// so claiming "every format is enforced" cannot rest on configuration. Walk
// the raw JSON of every declared official schema, collect every "format"
// keyword value, and fail the run if any format has no registered validator.
// This runs on schema bytes read through the same read guard as everything
// else, before any sample is validated.
function collectFormatKeywords(node, out) {
  if (Array.isArray(node)) {
    for (const item of node) collectFormatKeywords(item, out);
    return;
  }
  if (node && typeof node === 'object') {
    if (typeof node.format === 'string') out.add(node.format);
    for (const value of Object.values(node)) collectFormatKeywords(value, out);
  }
}

const schemaFormatSet = new Set();
let formatGateDirty = false;
for (const [rel, entry] of entriesByPath) {
  if (invalidEntries.has(rel) || entry.kind !== 'official-schema') continue;
  const raw = guardedReadBytes(rel, `format gate ${rel}`);
  if (raw === null) {
    formatGateDirty = true;
    continue;
  }
  try {
    collectFormatKeywords(JSON.parse(raw.toString('utf8')), schemaFormatSet);
  } catch (error) {
    problem('schema/format', `cannot parse ${rel} for the format gate: ${error.message}`);
    formatGateDirty = true;
  }
}
for (const format of [...schemaFormatSet].sort()) {
  if (!FORMAT_VALIDATORS[format]) {
    problem(
      'schema/format',
      `official schemas use format "${format}" but no validator is registered for it — refusing to run with an unenforced format`
    );
    formatGateDirty = true;
  }
}
if (!formatGateDirty) {
  ok(`format gate: [${[...schemaFormatSet].sort().join(', ')}] all registered and typed`);
}

const schemaCompilers = new Map();

function compilerFor(schemaRel, ref) {
  const key = `${schemaRel} ${ref}`;
  if (!schemaCompilers.has(key)) {
    const raw = guardedReadBytes(schemaRel, `schema ${schemaRel}`);
    if (raw === null) {
      schemaCompilers.set(key, null);
      return null;
    }
    let schema;
    try {
      schema = JSON.parse(raw.toString('utf8'));
    } catch (error) {
      problem('schema/compile', `cannot parse ${schemaRel}: ${error.message}`);
      schemaCompilers.set(key, null);
      return null;
    }
    try {
      const compiled =
        ref === '#' ? ajv.compile(schema) : ajv.compile({ $defs: schema.$defs, $ref: ref });
      schemaCompilers.set(key, compiled);
    } catch (error) {
      problem('schema/compile', `cannot compile ${schemaRel} ${ref}: ${error.message}`);
      schemaCompilers.set(key, null);
    }
  }
  return schemaCompilers.get(key);
}

function jsonPointer(obj, pointer) {
  if (!pointer || pointer === '#' || pointer === '/') return obj;
  let cur = obj;
  for (const raw of pointer.replace(/^#\/?/, '').split('/')) {
    if (cur === undefined || cur === null) return undefined;
    const seg = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    cur = cur[seg];
  }
  return cur;
}

const semanticChecks = [];
let schemaChecksRun = 0;
// A2A 1.0 JSON-RPC binding: the wire method name IS the proto service rpc
// name, spelled PascalCase — SendMessage, SendStreamingMessage, GetTask,
// ListTasks, CancelTask, ... (specification §9.1/§9.4 at the pinned commit,
// and the v1.2.0 SDK client/server transports, agree on this). The slash
// names below are the pre-1.0 (0.3-era) wire protocol; a 1.0 endpoint does
// NO transparent aliasing of them, so they are rejected with a pointed
// message rather than silently remapped to the new rpcs. The method table is
// derived from the pinned proto's rpc declarations (method -> request
// message), not maintained by hand where it could drift from the proto.
const A2A_LEGACY_METHODS = new Set([
  'message/send',
  'message/stream',
  'tasks/get',
  'tasks/list',
  'tasks/cancel',
  'tasks/resubscribe'
]);

for (const entry of lock.entries ?? []) {
  if (invalidEntries.has(entry.path)) continue; // rejected in hygiene/structure; never read its bytes
  if (diskSymlinks.has(entry.path)) continue; // symlinks point at directories; no JSON to read
  const isDir = DIR_KINDS.has(entry.kind);
  if (!entry.validations && !entry.checks) continue;
  let data;
  if (!isDir) {
    try {
      data = readJson(entry.path);
    } catch {
      problem(`validate/${entry.path}`, 'cannot parse JSON');
      continue;
    }
    if (data === null) continue; // read guard refused the bytes; problem recorded
  }
  for (const v of entry.validations ?? []) {
    const compiled = compilerFor(v.schema, v.ref);
    if (!compiled) continue;
    const target = v.at ? jsonPointer(data, v.at) : data;
    const valid = compiled(target);
    schemaChecksRun += 1;
    if (v.expect === 'valid' && !valid) {
      problem(
        `validate/${entry.path}`,
        `${v.ref}${v.at ? ` at ${v.at}` : ''} expected valid, got invalid: ${formatErrors(compiled.errors)}`
      );
    } else if (v.expect === 'invalid' && valid) {
      problem(
        `validate/${entry.path}`,
        `${v.ref}${v.at ? ` at ${v.at}` : ''} expected invalid, but the official schema accepts the sample`
      );
    } else {
      ok(`schema ${entry.path} ${v.ref}${v.at ? `@${v.at}` : ''} -> ${v.expect}`);
    }
  }
  if (entry.checks) {
    semanticChecks.push({ entry, data });
  }
}

function formatErrors(errors) {
  return (errors ?? [])
    .slice(0, 3)
    .map((e) => `${e.instancePath || '/'} ${e.message}`)
    .join('; ');
}

// ---------------------------------------------------------------------------
// 4. Semantic checks
// ---------------------------------------------------------------------------

const checks = {
  'agent-plugins:manifest-load-decision': checkAgentPluginsManifest,
  'agent-plugins:mcp-server-entries': checkAgentPluginsMcpServers,
  'agent-plugins:package-inventory': checkAgentPluginsPackage,
  'acp:method-direction': checkAcpMethodDirection,
  'a2a:wire': checkA2aWire,
  'mcp:http-envelope': checkMcpHttpEnvelope,
  'mcp:mrtr-roundtrip': checkMrtrRoundtrip
};
if (
  new Set(KNOWN_CHECK_NAMES).size !== new Set(Object.keys(checks)).size ||
  !KNOWN_CHECK_NAMES.every((n) => checks[n])
) {
  problem('lock-structure', 'internal: KNOWN_CHECK_NAMES and the check registry have diverged');
}

// --- Agent Plugins: manifest load decision (spec §5.2 / §5.3) --------------
// Unknown top-level fields: schema-rejected, but hosts MUST report + ignore
// and continue loading. Any other schema violation is fatal. This mirrors the
// spec rules for the manifest only; it is not a plugin runtime.

function manifestDecision(manifest) {
  const schema = compilerFor('official/agent-plugins/plugin.schema-1.0.0.json', '#');
  const valid = schema(manifest);
  if (valid) return { decision: 'load', ignoredFields: [] };
  const unknown = (schema.errors ?? [])
    .filter((e) => e.keyword === 'additionalProperties')
    .map((e) => (e.params ?? {}).additionalProperty)
    .filter((field) => field !== undefined);
  const other = (schema.errors ?? []).filter((e) => e.keyword !== 'additionalProperties');
  if (unknown.length > 0 && other.length === 0) {
    return { decision: 'load', ignoredFields: [...new Set(unknown)].sort() };
  }
  return { decision: 'reject', ignoredFields: [] };
}

function checkAgentPluginsManifest(entry, manifest, check) {
  const got = manifestDecision(manifest);
  const expectDecision = check.expect.decision;
  if (got.decision !== expectDecision) {
    problem(
      `check/${entry.path}`,
      `manifest decision "${got.decision}" does not match expected "${expectDecision}"`
    );
    return;
  }
  if (Array.isArray(check.expect.ignoredFields)) {
    const expectedIgnored = [...check.expect.ignoredFields].sort();
    if (JSON.stringify(got.ignoredFields) !== JSON.stringify(expectedIgnored)) {
      problem(
        `check/${entry.path}`,
        `ignored unknown fields [${got.ignoredFields}] do not match expected [${expectedIgnored}]`
      );
      return;
    }
  }
  ok(`check ${entry.path} manifest decision ${got.decision}`);
}

// --- Agent Plugins: per-server mcp.json decisions (spec §7.2.1 / §7.2.2) ---
// The official schema only constrains shape. These semantic rules are the
// host-side ones the spec assigns to the loader: stdio command containment,
// cwd form, remote URL shape and case-insensitive duplicate headers.

function mcpServerEntryReasons(server) {
  const reasons = [];
  const shape = compilerFor('official/agent-plugins/mcp.schema-1.0.0.json', '#/$defs/server');
  if (!shape(server)) reasons.push('schema');
  if (server && typeof server === 'object') {
    if (server.type === 'stdio') {
      if (typeof server.command === 'string' && server.command.startsWith('./')) {
        const resolved = `/${server.command}`.replace('/./', '/');
        if (resolved.split('/').includes('..')) reasons.push('containment');
      } else if (typeof server.command === 'string' && server.command.includes('/')) {
        reasons.push('containment');
      }
      if (typeof server.cwd === 'string' && !isValidCwd(server.cwd)) reasons.push('cwd-form');
    }
    if (server.type === 'streamable-http' || server.type === 'sse') {
      const urlReason = remoteUrlReason(server.url);
      if (urlReason) reasons.push(urlReason);
      if (hasCaseDuplicateHeader(server.headers)) reasons.push('duplicate-header-case');
    }
  }
  return reasons;
}

function isValidCwd(cwd) {
  if (cwd.startsWith('./')) return !cwd.split('/').includes('..');
  if (cwd === '${PLUGIN_ROOT}' || cwd.startsWith('${PLUGIN_ROOT}/'))
    return !cwd.split('/').includes('..');
  if (cwd === '${PLUGIN_DATA}' || cwd.startsWith('${PLUGIN_DATA}/'))
    return !cwd.split('/').includes('..');
  return false;
}

function remoteUrlReason(raw) {
  if (typeof raw !== 'string') return 'url-rules';
  let url;
  try {
    url = new URL(raw);
  } catch {
    return 'url-rules';
  }
  if (url.username !== '' || url.password !== '') return 'url-rules';
  if (url.hash !== '') return 'url-rules';
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'url-rules';
  const loopback =
    url.hostname === 'localhost' ||
    /^(127\.|10\.|192\.168\.|169\.254\.|::1$|fc00:|fd00:|fe80:)/.test(url.hostname) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(url.hostname);
  if (url.protocol === 'http:' && !loopback) return 'url-rules';
  return null;
}

function hasCaseDuplicateHeader(headers) {
  if (!headers || typeof headers !== 'object') return false;
  const seen = new Set();
  for (const name of Object.keys(headers)) {
    const lower = name.toLowerCase();
    if (seen.has(lower)) return true;
    seen.add(lower);
  }
  return false;
}

// Strict two-way server-set comparison, shared by the standalone
// mcp-server-entries check and the package-inventory check so the two can
// never diverge. Both key sets must align exactly: a server in the sample
// but absent from expect, or declared in expect but absent from the sample,
// are both rejected — no one-directional comparison anywhere.
function compareMcpServerVerdicts(entryPath, servers, expected, label) {
  const names = new Set([...Object.keys(servers), ...Object.keys(expected)]);
  for (const name of [...names].sort()) {
    const verdict = servers[name];
    const want = expected[name];
    if (verdict === undefined) {
      problem(
        `check/${entryPath}`,
        `${label}: expected server "${name}" is missing from the sample's mcpServers`
      );
      continue;
    }
    if (want === undefined) {
      problem(
        `check/${entryPath}`,
        `${label}: server "${name}" is present in the sample but not declared in expect.mcpServers`
      );
      continue;
    }
    if (want === 'valid') {
      if (verdict !== 'valid') {
        problem(
          `check/${entryPath}`,
          `${label}: server "${name}" expected valid, got [${verdict}]`
        );
      } else {
        ok(`check ${entryPath} ${label} server ${name} valid`);
      }
      continue;
    }
    const wantReasons = [...want].sort();
    const gotReasons = [...verdict].sort();
    if (verdict === 'valid') {
      problem(
        `check/${entryPath}`,
        `${label}: server "${name}" expected invalid [${wantReasons}], got valid`
      );
    } else if (JSON.stringify(gotReasons) !== JSON.stringify(wantReasons)) {
      problem(
        `check/${entryPath}`,
        `${label}: server "${name}" expected reasons [${wantReasons}], got [${gotReasons}]`
      );
    } else {
      ok(`check ${entryPath} ${label} server ${name} invalid: ${gotReasons.join('+')}`);
    }
  }
}

function verdictsFor(servers) {
  const got = {};
  for (const [name, server] of Object.entries(servers ?? {})) {
    const reasons = mcpServerEntryReasons(server);
    got[name] = reasons.length === 0 ? 'valid' : reasons;
  }
  return got;
}

function checkAgentPluginsMcpServers(entry, mcp, check) {
  compareMcpServerVerdicts(entry.path, verdictsFor(mcp?.mcpServers), check.expect, 'mcp server');
}

// --- Agent Plugins: package discovery + containment (spec §4 / §6 / §7) ----
// Walks the real fixture package directory. Skills are immediate child
// directories of skills/ containing SKILL.md; paths are containment-checked
// with realpath against the plugin root. Nothing here executes any component.

function checkAgentPluginsPackage(entry, _data, check) {
  const pkgRoot = path.join(fixtureRoot, check.package);
  if (!fs.existsSync(pkgRoot)) {
    problem(`check/${entry.path}`, `package directory "${check.package}" not found`);
    return;
  }
  const manifestRel = `${check.package}/plugin.json`;
  const manifestPath = path.join(pkgRoot, 'plugin.json');
  if (!fs.existsSync(manifestPath)) {
    if (check.expect.manifest !== 'reject') {
      problem(
        `check/${entry.path}`,
        `expected manifest decision "${check.expect.manifest}" but plugin.json is missing (reject)`
      );
    } else {
      ok(`check ${entry.path} package rejected (no plugin.json), components not loaded`);
    }
    if (check.expect.mcpServers !== undefined || check.expect.skills !== undefined) {
      problem(
        `check/${entry.path}`,
        'package-inventory declares skills/mcpServers expectations but the package is rejected (no plugin.json)'
      );
    }
    return;
  }
  let manifestDoc;
  try {
    manifestDoc = readJson(manifestRel, `package manifest ${manifestRel}`);
  } catch (error) {
    problem(`check/${entry.path}`, `package manifest is not JSON: ${error.message}`);
    return;
  }
  if (manifestDoc === null) return; // read guard refused; problem recorded
  const decision = manifestDecision(manifestDoc);
  if (decision.decision !== check.expect.manifest) {
    problem(
      `check/${entry.path}`,
      `package manifest decision "${decision.decision}" != expected "${check.expect.manifest}"`
    );
  } else {
    ok(`check ${entry.path} package manifest ${decision.decision}`);
  }

  const realRoot = fs.realpathSync(pkgRoot);
  const skillsDir = path.join(pkgRoot, 'skills');
  const foundSkills = [];
  const skipped = [];
  if (fs.existsSync(skillsDir) && fs.statSync(skillsDir).isDirectory()) {
    for (const child of fs.readdirSync(skillsDir).sort()) {
      const childPath = path.join(skillsDir, child);
      const stat = fs.lstatSync(childPath);
      if (!stat.isDirectory() && !stat.isSymbolicLink()) continue; // files are not skills
      const skillMd = path.join(childPath, 'SKILL.md');
      if (!fs.existsSync(skillMd)) continue; // no SKILL.md -> not a skill
      const real = fs.realpathSync(skillMd);
      if (!real.startsWith(`${realRoot}${path.sep}`)) {
        skipped.push(child);
        continue;
      }
      foundSkills.push(child);
    }
  }
  const expectedSkills = [...(check.expect.skills ?? [])].sort();
  if (JSON.stringify(foundSkills) !== JSON.stringify(expectedSkills)) {
    problem(
      `check/${entry.path}`,
      `discovered skills [${foundSkills}] != expected [${expectedSkills}]`
    );
  } else {
    ok(`check ${entry.path} skills [${foundSkills}]`);
  }
  const expectedSkipped = [...(check.expect.skippedSkills ?? [])].sort();
  if (JSON.stringify(skipped) !== JSON.stringify(expectedSkipped)) {
    problem(
      `check/${entry.path}`,
      `containment-skipped skills [${skipped}] != expected [${expectedSkipped}]`
    );
  } else if (skipped.length > 0) {
    ok(`check ${entry.path} skipped skills (outside plugin root) [${skipped}]`);
  }

  const mcpRel = `${check.package}/mcp.json`;
  const mcpPath = path.join(pkgRoot, 'mcp.json');
  const expectsServers = check.expect.mcpServers !== undefined;
  if (!fs.existsSync(mcpPath)) {
    if (expectsServers) {
      problem(
        `check/${entry.path}`,
        'expect.mcpServers is declared but the package has no root mcp.json'
      );
    }
    return;
  }
  if (!expectsServers) {
    problem(
      `check/${entry.path}`,
      'package has a root mcp.json but expect.mcpServers is not declared (two-way server-set comparison required)'
    );
    return;
  }
  let mcpDoc;
  try {
    mcpDoc = readJson(mcpRel, `package mcp config ${mcpRel}`);
  } catch (error) {
    problem(`check/${entry.path}`, `package mcp.json is not JSON: ${error.message}`);
    return;
  }
  if (mcpDoc === null) return; // read guard refused; problem recorded
  compareMcpServerVerdicts(
    entry.path,
    verdictsFor(mcpDoc.mcpServers),
    check.expect.mcpServers,
    'package mcp server'
  );
}

// --- ACP: method names and directions from the pinned meta.json -----------

let acpMetaCache; // read once through the guard, not once per sample
function acpMeta() {
  if (acpMetaCache === undefined) {
    try {
      acpMetaCache = readJson('official/acp/meta-v1.json', 'ACP meta.json');
    } catch (error) {
      problem('check/acp-meta', `official/acp/meta-v1.json is not JSON: ${error.message}`);
      acpMetaCache = null;
    }
  }
  return acpMetaCache;
}

function checkAcpMethodDirection(entry, data, check) {
  const meta = acpMeta();
  if (meta === null) return; // guard or parse failure already recorded
  const method = data?.method;
  if (typeof method !== 'string') {
    problem(`check/${entry.path}`, 'sample has no method to check');
    return;
  }
  const agentHandled = Object.values(meta.agentMethods ?? {});
  const clientHandled = Object.values(meta.clientMethods ?? {});
  const protocolLevel = Object.values(meta.protocolMethods ?? {});
  let actual;
  if (agentHandled.includes(method)) actual = 'client-to-agent';
  else if (clientHandled.includes(method)) actual = 'agent-to-client';
  else if (protocolLevel.includes(method)) actual = 'protocol-level';
  if (!actual) {
    problem(`check/${entry.path}`, `method "${method}" is not defined in the pinned ACP meta.json`);
    return;
  }
  if (actual !== check.expect) {
    problem(
      `check/${entry.path}`,
      `method "${method}" direction "${actual}" != expected "${check.expect}"`
    );
  } else {
    ok(`check ${entry.path} ${method} ${actual}`);
  }
}

// --- A2A: minimal proto-derived conformance --------------------------------
// Parses message fields, REQUIRED markers, oneof members and enums out of the
// pinned a2a.proto and checks samples against them (proto3 JSON naming:
// lowerCamelCase or original snake_case; enums as symbol names or integers).

function parseProto() {
  if (protoIndex) return protoIndex;
  const raw = guardedReadBytes('official/a2a/a2a-v1.0.0.proto', 'A2A proto');
  if (raw === null) {
    protoIndex = { messages: new Map(), enums: new Map(), rpcs: new Map() };
    return protoIndex;
  }
  const text = raw.toString('utf8');
  const noComments = text.replace(/\/\/[^\n]*/g, '');
  const messages = new Map();
  const enums = new Map();
  const enumRe = /enum\s+(\w+)\s*\{/g;
  let m;
  while ((m = enumRe.exec(noComments)) !== null) {
    const body = matchBlock(noComments, enumRe.lastIndex - 1);
    const values = new Set();
    for (const line of body.split('\n')) {
      const vm = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=/);
      if (vm) values.add(vm[1]);
    }
    enums.set(m[1], values);
  }
  const msgRe = /message\s+(\w+)\s*\{/g;
  while ((m = msgRe.exec(noComments)) !== null) {
    const body = matchBlock(noComments, msgRe.lastIndex - 1);
    messages.set(m[1], parseMessageBody(body));
  }
  protoIndex = { messages, enums, rpcs: parseRpcs(noComments) };
  return protoIndex;
}

function matchBlock(text, openBraceIndex) {
  let depth = 0;
  for (let i = openBraceIndex; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(openBraceIndex + 1, i);
    }
  }
  return '';
}

function parseMessageBody(body) {
  const fields = new Map(); // proto name -> {type, repeated, required}
  const oneofs = []; // {name, members: Map}
  const inner = stripNestedBlocks(body);
  const lines = inner.split(';');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const oneofMatch = trimmed.match(/^oneof\s+\w+\s*$/);
    if (oneofMatch) continue;
    const field = trimmed.match(
      /^(?:(repeated|optional|map)\s+)?(?:map\s*<[^>]+>\s+|[\w.]+\s+)?([a-z][a-z0-9_]*)\s*=\s*\d+(.*)$/s
    );
    if (!field) continue;
    const [, cardinality, name, rest] = field;
    const typeMatch = trimmed.match(
      /^(?:repeated\s+|optional\s+)?(?:map<[^>]+>|[A-Za-z_][\w.]*)\s+[a-z][a-z0-9_]*/
    );
    const type = typeMatch
      ? typeMatch[0]
          .replace(/^(repeated\s+|optional\s+)/, '')
          .replace(/\s+[a-z][a-z0-9_]*$/, '')
          .trim()
      : '';
    fields.set(name, {
      type,
      repeated: cardinality === 'repeated' || trimmed.startsWith('repeated'),
      required: /REQUIRED/.test(rest ?? '')
    });
  }
  // oneof members live in nested blocks; re-scan raw body for them
  const oneofRe = /oneof\s+(\w+)\s*\{/g;
  let om;
  while ((om = oneofRe.exec(body)) !== null) {
    const block = matchBlock(body, oneofRe.lastIndex - 1);
    const members = new Map();
    for (const line of block.split('\n')) {
      const fm = line.match(/^\s*(?:repeated\s+)?([\w.]+)\s+([a-z][a-z0-9_]*)\s*=\s*\d+/);
      if (fm) members.set(fm[2], { type: fm[1], repeated: false, required: false });
    }
    oneofs.push({ name: om[1], members });
  }
  return { fields, oneofs };
}

function stripNestedBlocks(body) {
  return body.replace(/oneof\s+\w+\s*\{[^}]*\}/g, ';');
}

function parseRpcs(text) {
  const rpcs = new Map();
  const rpcRe = /rpc\s+(\w+)\s*\(\s*(\w+)\s*\)\s*returns\s*\(\s*(?:stream\s+)?(\w+)/g;
  let m;
  while ((m = rpcRe.exec(text)) !== null) {
    rpcs.set(m[1], { request: m[2], response: m[3] });
  }
  return rpcs;
}

function camel(name) {
  return name.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
}

function protoFieldKeys(fieldProtoName) {
  return [camel(fieldProtoName), fieldProtoName];
}

// Well-known type JSON shapes. proto3 JSON does not serialize these as free
// JSON: Timestamp is an RFC 3339 string, Struct an object, Value any JSON
// value, Empty {}. Unknown google.protobuf.* types fail closed rather than
// pass as "any JSON".
const WKT_SHAPES = {
  'google.protobuf.Timestamp': (v, crumb, problems) => {
    if (typeof v !== 'string' || !RFC3339.test(v) || Number.isNaN(Date.parse(v))) {
      problems.push(`${crumb}: google.protobuf.Timestamp must be an RFC 3339 string`);
    }
  },
  'google.protobuf.Struct': (v, crumb, problems) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      problems.push(`${crumb}: google.protobuf.Struct must be a JSON object`);
    }
  },
  'google.protobuf.Value': () => true,
  'google.protobuf.Empty': (v, crumb, problems) => {
    const isEmptyObject =
      typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === 0;
    if (v !== undefined && !isEmptyObject) {
      problems.push(`${crumb}: google.protobuf.Empty must be absent or {}`);
    }
  }
};

// proto scalar widths. 32-bit integers arrive as JSON numbers only (proto3
// JSON emits them unquoted); 64-bit integers may be numbers or decimal
// strings and are range-checked exactly via BigInt on both branches; float /
// double are finite numbers (proto3 JSON permits the canonical strings
// "NaN" / "Infinity" / "-Infinity"). Nothing here coerces a value with
// String() or Number() — an array, object, bool or fractional number fails
// its type branch instead of being stringified into a pass.
const INT64_MIN = -9223372036854775808n;
const INT64_MAX = 9223372036854775807n;
const UINT64_MAX = 18446744073709551615n;
const PROTO_SCALARS = {
  int32: { kind: 'int32', min: -2147483648, max: 2147483647 },
  sint32: { kind: 'int32', min: -2147483648, max: 2147483647 },
  sfixed32: { kind: 'int32', min: -2147483648, max: 2147483647 },
  uint32: { kind: 'int32', min: 0, max: 4294967295 },
  fixed32: { kind: 'int32', min: 0, max: 4294967295 },
  int64: { kind: 'int64', min: INT64_MIN, max: INT64_MAX },
  sint64: { kind: 'int64', min: INT64_MIN, max: INT64_MAX },
  sfixed64: { kind: 'int64', min: INT64_MIN, max: INT64_MAX },
  uint64: { kind: 'int64', min: 0n, max: UINT64_MAX },
  fixed64: { kind: 'int64', min: 0n, max: UINT64_MAX },
  float: { kind: 'float' },
  double: { kind: 'float' }
};

function protoScalarProblem(crumb, type, item) {
  const shape = PROTO_SCALARS[type];
  if (shape.kind === 'int32') {
    return `${crumb}: ${type} must be an integer number in [${shape.min}, ${shape.max}] (got ${JSON.stringify(item)})`;
  }
  if (shape.kind === 'int64') {
    return `${crumb}: ${type} must be an integer in [${shape.min}, ${shape.max}], as a number or a decimal string (got ${JSON.stringify(item)})`;
  }
  return `${crumb}: ${type} must be a finite number, or "NaN"/"Infinity"/"-Infinity" (got ${JSON.stringify(item)})`;
}

function checkProtoScalar(crumb, type, item, problems) {
  const shape = PROTO_SCALARS[type];
  let valid;
  if (shape.kind === 'int32') {
    valid =
      typeof item === 'number' && Number.isInteger(item) && item >= shape.min && item <= shape.max;
  } else if (shape.kind === 'int64') {
    valid =
      (typeof item === 'number' &&
        Number.isInteger(item) &&
        BigInt(item) >= shape.min &&
        BigInt(item) <= shape.max) ||
      (typeof item === 'string' &&
        /^-?\d+$/.test(item) &&
        BigInt(item) >= shape.min &&
        BigInt(item) <= shape.max);
  } else {
    valid =
      (typeof item === 'number' && Number.isFinite(item)) ||
      item === 'NaN' ||
      item === 'Infinity' ||
      item === '-Infinity';
  }
  if (!valid) problems.push(protoScalarProblem(crumb, type, item));
}

function checkProtoValue(entry, messageName, value, breadcrumb, problems) {
  const { messages, enums } = parseProto();
  const def = messages.get(messageName);
  if (!def) {
    problems.push(`${breadcrumb}: unknown message ${messageName}`);
    return;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    problems.push(`${breadcrumb}: expected object for ${messageName}`);
    return;
  }
  const known = new Map();
  for (const [protoName, info] of def.fields) {
    for (const key of protoFieldKeys(protoName)) known.set(key, { ...info, protoName });
  }
  for (const oneof of def.oneofs) {
    for (const [memberName, info] of oneof.members) {
      for (const key of protoFieldKeys(memberName))
        known.set(key, { ...info, protoName: memberName, oneof: oneof.name });
    }
  }
  const seenProtoFields = new Map(); // protoName -> first JSON key it arrived under
  for (const [key, fieldValue] of Object.entries(value)) {
    const info = known.get(key);
    if (!info) {
      problems.push(`${breadcrumb}.${key}: not a field of ${messageName} in the pinned proto`);
      continue;
    }
    if (seenProtoFields.has(info.protoName)) {
      problems.push(
        `${breadcrumb}: field ${info.protoName} provided under both "${seenProtoFields.get(info.protoName)}" and "${key}" (proto3 JSON allows either name, not both)`
      );
      continue;
    }
    seenProtoFields.set(info.protoName, key);
    if (info.repeated && !Array.isArray(fieldValue)) {
      problems.push(`${breadcrumb}.${key}: proto repeated field must be a JSON array`);
      continue;
    }
    const items = info.repeated ? fieldValue : [fieldValue];
    for (const item of items) {
      if (enums.has(info.type)) {
        if (typeof item === 'string' ? !enums.get(info.type).has(item) : !Number.isInteger(item)) {
          problems.push(`${breadcrumb}.${key}: "${item}" is not a ${info.type} value`);
        }
      } else if (messages.has(info.type)) {
        checkProtoValue(entry, info.type, item, `${breadcrumb}.${key}`, problems);
      } else if (WKT_SHAPES[info.type]) {
        WKT_SHAPES[info.type](item, `${breadcrumb}.${key}`, problems);
      } else if (info.type.startsWith('google.protobuf.')) {
        problems.push(
          `${breadcrumb}.${key}: well-known type ${info.type} is not covered by this checker (failing closed)`
        );
      } else if (info.type === 'string') {
        if (typeof item !== 'string') problems.push(`${breadcrumb}.${key}: expected string`);
      } else if (info.type === 'bool') {
        if (typeof item !== 'boolean') problems.push(`${breadcrumb}.${key}: expected boolean`);
      } else if (info.type === 'bytes') {
        if (typeof item !== 'string' || !BASE64.test(item)) {
          problems.push(`${breadcrumb}.${key}: proto bytes field must be a base64 string`);
        }
      } else if (PROTO_SCALARS[info.type]) {
        checkProtoScalar(`${breadcrumb}.${key}`, info.type, item, problems);
      } else {
        // Neither a message, enum, WKT nor known scalar: this checker refuses
        // rather than wave the value through on an unhandled type.
        problems.push(
          `${breadcrumb}.${key}: field type ${info.type || '(unparsed)'} is not covered by this checker (failing closed)`
        );
      }
    }
  }
  // Oneof members are mutually exclusive: at most one may be set per oneof.
  for (const oneof of def.oneofs) {
    const setMembers = [...oneof.members.keys()].filter((member) =>
      protoFieldKeys(member).some((k) => value[k] !== undefined)
    );
    if (setMembers.length > 1) {
      problems.push(
        `${breadcrumb}: oneof "${oneof.name}" has multiple members set (${setMembers.join(', ')})`
      );
    }
  }
  for (const [protoName, info] of def.fields) {
    if (!info.required) continue;
    const present = protoFieldKeys(protoName).some((k) => value[k] !== undefined);
    if (!present)
      problems.push(`${breadcrumb}: missing REQUIRED field ${protoName} of ${messageName}`);
  }
}

function checkA2aWire(entry, data, check) {
  const problems = [];
  const { rpcs } = parseProto();
  if (check.mode === 'card') {
    checkProtoValue(entry, 'AgentCard', data, 'card', problems);
    if (check.protoExpect === 'valid' && problems.length > 0) {
      problem(`check/${entry.path}`, `card expected proto-valid: ${problems.join('; ')}`);
    } else if (check.protoExpect === 'invalid' && problems.length === 0) {
      problem(
        `check/${entry.path}`,
        'card expected to violate the pinned proto (missing REQUIRED fields or unknown fields), but it conforms'
      );
    } else {
      ok(`check ${entry.path} a2a:card proto=${check.protoExpect}`);
    }
    if (check.wireVersion) {
      const interfaces = data.supportedInterfaces ?? data.supported_interfaces ?? [];
      const versions = interfaces.map((i) => i?.protocolVersion ?? i?.protocol_version);
      const supported = versions.length > 0 && versions.every((v) => v === '1.0');
      if (supported !== (check.wireVersion === 'supported')) {
        problem(
          `check/${entry.path}`,
          `wire versions [${versions}] do not match expected "${check.wireVersion}"`
        );
      } else {
        ok(`check ${entry.path} a2a:wire ${check.wireVersion} [${versions}]`);
      }
    }
    return;
  }
  if (check.mode === 'request') {
    if (data.jsonrpc !== '2.0' || (typeof data.id !== 'string' && typeof data.id !== 'number')) {
      problems.push('envelope is not a JSON-RPC 2.0 request');
    }
    const rpc = rpcs.get(data.method);
    if (!rpc) {
      problems.push(
        A2A_LEGACY_METHODS.has(data.method)
          ? `method "${data.method}" is a pre-1.0 (0.3-era) wire name; the 1.0 JSON-RPC binding uses the PascalCase proto rpc names (e.g. "SendMessage", "GetTask") with no transparent aliasing`
          : `method "${data.method}" is not a service rpc in the pinned A2A proto; 1.0 wire methods are the PascalCase rpc names (e.g. "SendMessage", "GetTask")`
      );
    } else {
      checkProtoValue(entry, rpc.request, data.params ?? {}, 'params', problems);
    }
  } else if (check.mode === 'response') {
    // JSON-RPC 2.0 response envelope: id is string | number | null (null is
    // reserved for replies to unknown ids), and result / error are mutually
    // exclusive — exactly one must be present.
    if (data.jsonrpc !== '2.0') problems.push('envelope is not a JSON-RPC 2.0 response');
    if (!('id' in data)) {
      problems.push('response has no id member');
    } else if (data.id !== null && typeof data.id !== 'string' && typeof data.id !== 'number') {
      problems.push(
        `response id must be a string, a number or null (got ${JSON.stringify(data.id)})`
      );
    }
    const hasResult = Object.prototype.hasOwnProperty.call(data, 'result');
    const hasError = Object.prototype.hasOwnProperty.call(data, 'error');
    if (hasResult && hasError) {
      problems.push('result and error are mutually exclusive in a JSON-RPC response');
    } else if (!hasResult && !hasError) {
      problems.push('response carries neither result nor error');
    } else if (hasError) {
      const err = data.error;
      if (
        !err ||
        typeof err !== 'object' ||
        Array.isArray(err) ||
        !Number.isInteger(err.code) ||
        typeof err.message !== 'string'
      ) {
        problems.push('error must be an object with integer code and string message');
      }
    } else {
      checkProtoValue(entry, check.resultMessage, data.result, 'result', problems);
    }
  }
  if (check.expect === 'valid' && problems.length > 0) {
    problem(`check/${entry.path}`, `expected valid, got: ${problems.join('; ')}`);
  } else if (check.expect === 'invalid' && problems.length === 0) {
    problem(`check/${entry.path}`, 'expected to be rejected by the pinned proto, but it conforms');
  } else {
    ok(`check ${entry.path} a2a:${check.mode} ${check.expect}`);
  }
}

// --- MCP: HTTP envelope consistency (2026-07-28 transport rules) -----------
// Mirrors the pinned schema's RequestMetaObject description plus the official
// Streamable HTTP page: MCP-Protocol-Version must equal the body _meta value,
// Mcp-Method the body method, Mcp-Name the body params.name; no session or
// resumption headers exist in the modern profile.

function headerLookup(headers) {
  const map = new Map();
  for (const [name, value] of Object.entries(headers ?? {})) map.set(name.toLowerCase(), value);
  return map;
}

function checkMcpHttpEnvelope(entry, envelope, check) {
  const problems = [];
  const headers = headerLookup(envelope.http?.headers);
  const body = envelope.body ?? {};
  const meta = body.params?._meta ?? {};
  const bodyVersion = meta['io.modelcontextprotocol/protocolVersion'];
  if (envelope.http?.method !== 'POST')
    problems.push(`HTTP method ${envelope.http?.method} is not POST`);
  if (!headers.get('mcp-protocol-version')) problems.push('missing MCP-Protocol-Version header');
  if (!headers.get('mcp-method')) problems.push('missing Mcp-Method header');
  if (headers.get('mcp-protocol-version') && headers.get('mcp-protocol-version') !== bodyVersion) {
    problems.push(
      `MCP-Protocol-Version header ${headers.get('mcp-protocol-version')} != body _meta ${bodyVersion}`
    );
  }
  if (headers.get('mcp-method') && headers.get('mcp-method') !== body.method) {
    problems.push(`Mcp-Method header ${headers.get('mcp-method')} != body method ${body.method}`);
  }
  const nameSource = body.params?.name ?? body.params?.uri;
  if (
    headers.get('mcp-name') &&
    nameSource !== undefined &&
    headers.get('mcp-name') !== nameSource
  ) {
    problems.push(`Mcp-Name header ${headers.get('mcp-name')} != body value ${nameSource}`);
  }
  if (headers.get('mcp-session-id'))
    problems.push('Mcp-Session-Id present: modern HTTP has no protocol-level sessions');
  if (headers.get('last-event-id'))
    problems.push('Last-Event-ID present: modern streams are not resumable');
  const accept = headers.get('accept') ?? '';
  if (
    envelope.http?.method === 'POST' &&
    !(accept.includes('application/json') && accept.includes('text/event-stream'))
  ) {
    problems.push('Accept header must list application/json and text/event-stream');
  }
  const mismatch = problems.length > 0;
  const expectReject = check.expect.startsWith('reject');
  if (mismatch !== expectReject) {
    problem(
      `check/${entry.path}`,
      `envelope consistency "${mismatch ? 'mismatch' : 'consistent'}" != expected "${check.expect}" (${problems.join('; ')})`
    );
  } else {
    ok(`check ${entry.path} envelope ${check.expect}`);
  }
}

// --- MCP: MRTR pairing ------------------------------------------------------

function checkMrtrRoundtrip(entry, resumed, check) {
  let inputRequired;
  try {
    inputRequired = readJson(check.inputRequired, 'MRTR round-one sample');
  } catch (error) {
    problem(`check/${entry.path}`, `MRTR inputRequired is not JSON: ${error.message}`);
    return;
  }
  if (inputRequired === null) return; // read guard refused; problem recorded
  const requested = inputRequired?.result?.inputRequests ?? {};
  const responses = resumed?.params?.inputResponses ?? {};
  const requestedKeys = Object.keys(requested).sort();
  const responseKeys = Object.keys(responses).sort();
  const problems = [];
  if (JSON.stringify(requestedKeys) !== JSON.stringify(responseKeys)) {
    problems.push(`inputRequests [${requestedKeys}] != inputResponses [${responseKeys}]`);
  }
  const stateIn = inputRequired?.result?.requestState;
  const stateOut = resumed?.params?.requestState;
  if (stateIn !== undefined && stateIn !== stateOut) {
    problems.push(`requestState ${stateOut} != round-one ${stateIn}`);
  }
  if (Object.keys(requested).length === 0) problems.push('round one declared no inputRequests');
  if (problems.length > 0) {
    problem(`check/${entry.path}`, `MRTR roundtrip failed: ${problems.join('; ')}`);
  } else {
    ok(`check ${entry.path} MRTR keys+state match`);
  }
}

// ---------------------------------------------------------------------------
// Semantic check dispatch (runs last: every const the check implementations
// rely on must be initialized before this loop)
// ---------------------------------------------------------------------------

for (const { entry, data } of semanticChecks) {
  if (invalidEntries.has(entry.path)) continue; // config already rejected; do not run it
  for (const check of entry.checks ?? []) {
    const impl = checks[check.name];
    if (!impl) {
      problem(`check/${entry.path}`, `unknown semantic check "${check.name}"`);
      continue;
    }
    try {
      impl(entry, data, check);
    } catch (error) {
      problem(`check/${entry.path}`, `check "${check.name}" crashed: ${error.message}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

console.log(
  `P25a protocol fixture validation: ${passed} checks passed, ${failures.length} failed, ${schemaChecksRun} schema validations run`
);
if (failures.length > 0) {
  console.error('FAILURES:');
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('OK');
