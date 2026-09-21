// SQL migration parser for the legacy migration sets.
//
// Honest-scope statement: this is a conservative textual parser, not a SQL
// engine. Migration files are grouped into SETS by their repository-relative
// directory — only `backend/migrations` is the production sequence; snapshot /
// scratch / release-copy / plugin sets are folded separately and never merged
// into it. Within a set, statements are split into `;`-fragments and matched
// on comment-stripped, whitespace-normalized text (multi-line renames and
// drop lists parse), and table DDL that produces no events is kept as an
// explicit per-migration residue marker instead of being silently dropped.
// Limits are enumerated in PARSER_LIMITS and surfaced in the ledger.

import path from 'node:path';
import { readFileSync } from 'node:fs';
import type { ScannedFile } from './fs-scan';
import type { MigrationSetLabel, TableEvent } from './types';

export interface RawTableEvent extends TableEvent {
  readonly tableName: string;
  readonly renameTarget?: string | undefined;
}

export const PARSER_LIMITS: readonly string[] = [
  'migration files are grouped into independent sets by their repository-relative migrations directory; only backend/migrations is the production sequence — other sets (release snapshots, scratch copies, plugin databases, unknown directories) fold their own lifecycles and never merge into it',
  'statement matching runs on comment-stripped, whitespace-normalized statement fragments, so multi-line ALTER TABLE ... RENAME TO / DROP TABLE lists parse; string literals containing DDL-shaped prose could in theory false-match',
  'CREATE TABLE inside EXECUTE format(...) is extracted when the table name is a literal; column types substituted by format args are not resolved',
  'ALTER TABLE ... RENAME TO inside DO blocks is recorded as a rename with needsReview=true (conditional execution path)',
  'schema-qualified names are recorded as written; public. prefix is not stripped',
  'ALTER TABLE add/drop column, CREATE/DROP INDEX, policies, comments, grants do not affect table lifecycle and are not recorded per-table; lifecycle-neutral ALTER verbs are recognized even when fused with plpgsql guards (BEGIN/IF/THEN) inside one fragment, while non-literal dynamic ALTER/CREATE stays residue',
  'CREATE TABLE ... AS SELECT result tables ARE recorded as create events with needsReview=true (name is literal; column shape is not parsed)',
  'table-DDL fragments the parser cannot turn into events (non-literal dynamic SQL, partition syntax, unknown forms) become per-migration residue: affected tables get needsReview and the ledger counts residue migrations — unparseable is never treated as nonexistent',
  'non-numbered .sql files inside a migrations directory are read for digests but not sequenced as migrations'
];

const MIGRATION_NAME = /^(\d+)(?:_.*)?\.sql$/;

export function isMigrationSql(relativePath: string): boolean {
  const segments = relativePath.split('/');
  const dir = segments.length > 1 ? (segments[segments.length - 2] ?? '') : '';
  const base = segments[segments.length - 1] ?? '';
  return dir === 'migrations' && MIGRATION_NAME.test(base);
}

/** Repository-relative directory of the migrations set a file belongs to. */
export function migrationSetDir(relativePath: string): string {
  return path.posix.dirname(relativePath);
}

/**
 * Classifies a migration set. Only the exact path backend/migrations is
 * production — not a heuristic: a shadow backend/migrations directory under
 * some hidden parent is a different set. Unknown sets stay 'unknown' and
 * force needsReview on their tables.
 */
export function classifyMigrationSet(setDir: string): MigrationSetLabel {
  if (setDir === 'backend/migrations') return 'production';
  const segments = setDir.split('/');
  const hidden = segments.find((segment) => segment.startsWith('.') && segment !== '.');
  if (hidden !== undefined) {
    if (segments[0] === '.local') return 'local-scratch';
    if (segments[0] === '.codex-docs-release') return 'release-snapshot';
    return 'hidden-copy';
  }
  if (
    segments.includes('testdata') ||
    segments.includes('fixtures') ||
    segments.includes('fixture')
  ) {
    return 'fixture';
  }
  if (segments[0] === 'plugins') return 'plugin-database';
  return 'unknown';
}

interface Statement {
  readonly text: string;
  /** True when the DDL sits inside a DO block (conditional path). */
  readonly insideDo: boolean;
}

/**
 * Splits SQL text into statements. A `DO $tag$ ... $tag$` block is one
 * statement; its body is scanned for conditional DDL.
 */
export function splitStatements(text: string): Statement[] {
  const statements: Statement[] = [];
  let buffer = '';
  let dollarTag: string | null = null;
  let inSingleQuote = false;
  let inLineComment = false;
  let doBlock = false;
  const flush = (insideDo: boolean): void => {
    const trimmed = buffer.trim();
    if (trimmed !== '') statements.push({ text: trimmed, insideDo });
    buffer = '';
  };
  for (const rawLine of text.split('\n')) {
    let line = rawLine;
    if (inLineComment && !line.includes('--')) {
      // comment ended with the previous newline
      inLineComment = false;
    }
    if (!inSingleQuote && dollarTag === null) {
      const commentIndex = line.indexOf('--');
      if (commentIndex >= 0 && !line.slice(0, commentIndex).includes("'")) {
        line = line.slice(0, commentIndex);
        inLineComment = true;
      }
    }
    if (dollarTag === null && !inSingleQuote) {
      const doMatch = /\bDO\s+(\$[A-Za-z_0-9]*\$)/.exec(line);
      if (doMatch?.[1] !== undefined) {
        // start of a DO block: flush anything before it
        flush(doBlock);
        dollarTag = doMatch[1];
        doBlock = true;
        buffer = line.slice(line.indexOf(dollarTag) + dollarTag.length);
        // closing tag may be on the same line
        const closeIndex = buffer.indexOf(dollarTag);
        if (closeIndex >= 0) {
          buffer = buffer.slice(0, closeIndex);
          dollarTag = null;
        }
        continue;
      }
    }
    if (dollarTag !== null) {
      const closeIndex = line.indexOf(dollarTag);
      if (closeIndex >= 0) {
        buffer += `\n${line.slice(0, closeIndex)}`;
        flush(doBlock);
        doBlock = false;
        dollarTag = null;
        continue;
      }
      buffer += `\n${line}`;
      continue;
    }
    buffer += `\n${line}`;
    // Track quote state and statement end outside quotes.
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      if (inLineComment) break;
      if (char === "'" && line[index - 1] !== '\\') inSingleQuote = !inSingleQuote;
    }
    if (!inSingleQuote && line.trimEnd().endsWith(';')) {
      flush(doBlock);
    }
  }
  flush(doBlock);
  return statements;
}

/** Strips -- comments and collapses all whitespace for structural matching. */
function normalizeSql(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const index = line.indexOf('--');
      return index >= 0 ? line.slice(0, index) : line;
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** `;`-separated fragments of a normalized statement or DO body. */
function fragments(normalized: string): string[] {
  return normalized
    .split(';')
    .map((fragment) => fragment.trim())
    .filter((fragment) => fragment !== '');
}

interface ExtractedEvent {
  readonly op: 'create' | 'drop' | 'rename-from' | 'rename-to';
  readonly tableName: string;
  readonly renameTarget?: string | undefined;
  readonly head: string;
  readonly needsReview: boolean;
  readonly reason?: string | undefined;
}

/**
 * One combined alternation over a normalized fragment, so matches come out in
 * text order regardless of line breaks. The EXECUTE-format branch consumes
 * the CREATE inside its string, preventing a double event.
 */
const DDL_MATCHER = new RegExp(
  [
    // EXECUTE format('CREATE TABLE name(...)', ...) — dynamic create; literal name only.
    "EXECUTE\\s+format\\(\\s*'CREATE\\s+(?:(?:UNLOGGED|TEMP|TEMPORARY)\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?([a-zA-Z_][\\w$.]*)",
    // ALTER TABLE a RENAME TO b
    'ALTER\\s+TABLE\\s+(?:ONLY\\s+)?(?:IF\\s+EXISTS\\s+)?([a-zA-Z_][\\w$.]*)\\s+RENAME\\s+TO\\s+([a-zA-Z_][\\w$.]*)',
    // DROP TABLE a, b (CASCADE/RESTRICT suffixes ignored per name)
    'DROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?([a-zA-Z_][\\w$.]*(?:\\s*,\\s*[a-zA-Z_][\\w$.]*)*)',
    // CREATE [UNLOGGED|TEMP|TEMPORARY] TABLE [IF NOT EXISTS] name (rest kept to detect AS SELECT)
    'CREATE\\s+(?:(UNLOGGED|TEMP|TEMPORARY)\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?([a-zA-Z_][\\w$.]*)([^;]*)'
  ].join('|'),
  'gi'
);

/** Extracts events from one normalized fragment (matcher is stateful). */
function extractFromFragment(fragment: string, conditional: boolean): ExtractedEvent[] {
  const extracted: ExtractedEvent[] = [];
  DDL_MATCHER.lastIndex = 0;
  for (let match = DDL_MATCHER.exec(fragment); match !== null; match = DDL_MATCHER.exec(fragment)) {
    const head = fragment.slice(match.index, Math.min(match.index + 160, fragment.length));
    // Group layout follows the alternation order above; index 0 is the whole
    // match, so the hole skips it.
    const [, dynamicName, renameFrom, renameTo, dropNames, tempKeyword, createName, createRest] =
      match;
    if (dynamicName !== undefined) {
      extracted.push({
        op: 'create',
        tableName: dynamicName,
        head,
        needsReview: true,
        reason: 'CREATE TABLE inside EXECUTE format(): column types come from format arguments'
      });
    } else if (renameFrom !== undefined && renameTo !== undefined) {
      extracted.push({
        op: 'rename-from',
        tableName: renameFrom,
        renameTarget: renameTo,
        head,
        needsReview: conditional,
        reason: conditional ? 'rename guarded by DO-block condition' : undefined
      });
      extracted.push({
        op: 'rename-to',
        tableName: renameTo,
        head,
        needsReview: conditional,
        reason: conditional ? 'rename guarded by DO-block condition' : undefined
      });
    } else if (dropNames !== undefined) {
      for (const name of dropNames.split(/\s*,\s*/)) {
        extracted.push({
          op: 'drop',
          tableName: name,
          head,
          needsReview: conditional,
          reason: conditional ? 'drop guarded by DO-block condition' : undefined
        });
      }
    } else if (createName !== undefined) {
      if ((tempKeyword ?? '').toUpperCase().startsWith('TEMP')) {
        extracted.push({
          op: 'create',
          tableName: createName,
          head,
          needsReview: conditional,
          reason: 'CREATE TEMP TABLE: scratch table inside one migration, not persistent schema'
        });
      } else if (/\bAS\s+(\(|SELECT\b)/i.test(createRest ?? '')) {
        extracted.push({
          op: 'create',
          tableName: createName,
          head,
          needsReview: true,
          reason: 'CREATE TABLE ... AS SELECT: result table name recorded; column shape not parsed'
        });
      } else {
        extracted.push({
          op: 'create',
          tableName: createName,
          head,
          needsReview: conditional,
          reason: conditional ? 'create guarded by DO-block condition' : undefined
        });
      }
    }
  }
  return extracted;
}

/** Any fragment mentioning table-level CREATE/ALTER/DROP verbs. */
function isTableDdl(fragment: string): boolean {
  return /\b(CREATE|ALTER|DROP)\s+(UNLOGGED\s+|TEMP\s+|TEMPORARY\s+)?TABLE\b/i.test(fragment);
}

/**
 * Table-DDL fragments that provably do not change which tables exist, so their
 * absence from the event stream is not information loss. Two forms are
 * provable: an ALTER TABLE with a literal name and a lifecycle-neutral verb —
 * matched UNANCHORED because guarded DO blocks fuse `BEGIN IF ... THEN` onto
 * the same fragment, and a literal-named ADD/DROP COLUMN stays neutral behind
 * any guard (a residual non-literal `ALTER TABLE %I` cannot match the name
 * pattern and stays residue) — and CREATE/DROP of non-table objects, matched
 * anchored so a fragment led by other text with genuinely unattributable DDL
 * inside is never silently cleared. Unparseable must never be treated as
 * nonexistent; plain non-DDL statements never reach this check because the
 * residue gate already requires a table-level CREATE/ALTER/DROP verb.
 */
function isIgnorableDdl(fragment: string): boolean {
  return (
    // The table-name position may also be spelled with format placeholders
    // (%I, %s, schema-qualified %I.%I): ADD/DROP COLUMN, RENAME
    // COLUMN/CONSTRAINT/INDEX etc. are lifecycle-neutral regardless of how the
    // name is spelled. RENAME TO (a real table rename) is deliberately absent,
    // so dynamic table renames stay residue.
    /ALTER\s+TABLE\s+(?:ONLY\s+)?(?:IF\s+EXISTS\s+)?[a-zA-Z_%][\w$."%]*\s+(?:ADD|DROP|ALTER|ENABLE|DISABLE|OWNER|SET|RESET|VALIDATE|CLUSTER|ATTACH|DETACH|INHERIT|REPLICA|RENAME\s+(?:COLUMN|CONSTRAINT|INDEX))\b/i.test(
      fragment
    ) ||
    /^(?:CREATE|DROP)\s+(?:OR\s+REPLACE\s+)?(?:UNIQUE\s+)?(?:INDEX|VIEW|MATERIALIZED\s+VIEW|TRIGGER|POLICY|RULE|SEQUENCE|FUNCTION|PROCEDURE|TYPE|DOMAIN|EXTENSION|SCHEMA|ROLE|USER|OWNED)\b/i.test(
      fragment
    )
  );
}

export interface MigrationFile {
  readonly sortKey: string;
  readonly file: ScannedFile;
  readonly setDir: string;
  readonly setLabel: MigrationSetLabel;
  readonly statements: readonly Statement[];
  /** Heads of table-DDL fragments that produced no events (parser residue). */
  readonly residueHeads: readonly string[];
}

export function loadMigrations(files: readonly ScannedFile[]): MigrationFile[] {
  const loaded: MigrationFile[] = [];
  for (const file of files) {
    if (!isMigrationSql(file.relativePath)) continue;
    const base = path.posix.basename(file.relativePath);
    const number = MIGRATION_NAME.exec(base)?.[1] ?? '';
    const setDir = migrationSetDir(file.relativePath);
    const statements = splitStatements(readFileSync(file.absolutePath, 'utf8'));
    const residueHeads: string[] = [];
    for (const statement of statements) {
      for (const fragment of fragments(normalizeSql(statement.text))) {
        if (extractFromFragment(fragment, statement.insideDo).length > 0) continue;
        if (isTableDdl(fragment) && !isIgnorableDdl(fragment)) {
          residueHeads.push(fragment.slice(0, 120));
        }
      }
    }
    loaded.push({
      // Zero-pad the numeric key so lexicographic order matches numeric order
      // within a set; the set dir keeps same-numbered files in different
      // sets from interleaving.
      sortKey: `${number.padStart(8, '0')}|${base}|${file.relativePath}`,
      file,
      setDir,
      setLabel: classifyMigrationSet(setDir),
      statements,
      residueHeads
    });
  }
  loaded.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));
  return loaded;
}

/**
 * Extracts table lifecycle events from one migration. Statements (DO bodies
 * included) are normalized and split into fragments; everything inside a DO
 * block is conditional. The migration reference is the full repository-
 * relative path — never a bare basename, which would collide across sets.
 */
export function parseMigrationEvents(migration: MigrationFile): RawTableEvent[] {
  const events: RawTableEvent[] = [];
  for (const statement of migration.statements) {
    for (const fragment of fragments(normalizeSql(statement.text))) {
      for (const event of extractFromFragment(fragment, statement.insideDo)) {
        events.push({
          migration: migration.file.relativePath,
          op: event.op,
          tableName: event.tableName,
          renameTarget: event.renameTarget,
          head: event.head,
          needsReview: event.needsReview,
          reason: event.reason
        });
      }
    }
  }
  return events;
}

export interface TableLifecycle {
  readonly canonicalName: string;
  readonly aliases: string[];
  readonly events: RawTableEvent[];
  readonly finalState: 'live' | 'dropped' | 'temp' | 'unresolved';
  readonly needsReview: boolean;
}

/**
 * Folds ordered events into per-table lifecycles. Rename chains merge the old
 * name into the canonical (final) name. Conflicting renames of one old name,
 * or drops of names never created, keep needsReview and finalState unresolved
 * instead of guessing. Only meaningful within ONE migration set — callers
 * group events by set first; cross-set histories never share a lifecycle.
 */
export function foldLifecycles(events: readonly RawTableEvent[]): Map<string, TableLifecycle> {
  const renameOf = new Map<string, string>();
  const conflicts = new Set<string>();
  for (const event of events) {
    if (event.op !== 'rename-from' || event.renameTarget === undefined) continue;
    const existing = renameOf.get(event.tableName);
    if (existing !== undefined && existing !== event.renameTarget) {
      conflicts.add(event.tableName);
      continue;
    }
    renameOf.set(event.tableName, event.renameTarget);
  }

  const resolveCanonical = (
    name: string
  ): { canonical: string; chain: string[]; conflicted: boolean } => {
    const chain: string[] = [];
    let current = name;
    let conflicted = conflicts.has(name);
    for (let guard = 0; guard < 32; guard += 1) {
      const next = renameOf.get(current);
      if (next === undefined || next === current) break;
      if (chain.includes(next)) {
        conflicted = true;
        break;
      }
      chain.push(current);
      if (conflicts.has(next)) conflicted = true;
      current = next;
    }
    return { canonical: current, chain, conflicted };
  };

  // Created/dropped names are compared in canonical form, so a rename chain
  // (create a → rename to b → drop b) is not mistaken for a dangling drop.
  const createdCanonical = new Set<string>();
  for (const event of events) {
    if (event.op === 'create') createdCanonical.add(resolveCanonical(event.tableName).canonical);
  }

  const buckets = new Map<
    string,
    { events: RawTableEvent[]; aliases: Set<string>; conflicted: boolean }
  >();
  for (const event of events) {
    const { canonical, chain, conflicted } = resolveCanonical(event.tableName);
    const bucket = buckets.get(canonical) ?? {
      events: [],
      aliases: new Set<string>(),
      conflicted: false
    };
    bucket.events.push(event);
    for (const prior of chain) bucket.aliases.add(prior);
    if (conflicted) bucket.conflicted = true;
    buckets.set(canonical, bucket);
  }

  const result = new Map<string, TableLifecycle>();
  for (const [canonical, bucket] of [...buckets.entries()].sort((a, b) =>
    compareString(a[0], b[0])
  )) {
    const ordered = bucket.events;
    const anyTempCreate = ordered.some((event) => event.reason?.includes('CREATE TEMP TABLE'));
    const danglingDrop = ordered.some(
      (event) =>
        event.op === 'drop' && !createdCanonical.has(resolveCanonical(event.tableName).canonical)
    );
    const needsReview =
      bucket.conflicted || danglingDrop || ordered.some((event) => event.needsReview);
    let state: TableLifecycle['finalState'];
    if (anyTempCreate && ordered.every((event) => event.reason?.includes('CREATE TEMP TABLE'))) {
      state = 'temp';
    } else if (bucket.conflicted) {
      state = 'unresolved';
    } else {
      state = lastMeaningfulOp(ordered) === 'drop' ? 'dropped' : 'live';
    }
    result.set(canonical, {
      canonicalName: canonical,
      aliases: [...bucket.aliases].sort(),
      events: ordered,
      finalState: state,
      needsReview
    });
  }
  return result;
}

function lastMeaningfulOp(ordered: readonly RawTableEvent[]): 'drop' | 'create' | 'none' {
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    const event = ordered[index];
    if (event === undefined) continue;
    if (event.op === 'drop') return 'drop';
    if (event.op === 'create') return 'create';
  }
  return 'none';
}

export function compareString(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
