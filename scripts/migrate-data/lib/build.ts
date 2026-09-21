// Assembles the four machine-readable ledgers from a scan of the legacy
// source plus the reviewed manual-overrides layer. The committed JSON is the
// exact output of this build: the validator re-runs it and fails on drift.

import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  assertSafeOutRoot,
  assertSafeSourceRoot,
  isReadableSource,
  readTargetedFile,
  walkFiles,
  type ScannedFile
} from './fs-scan';
import {
  foldLifecycles,
  loadMigrations,
  parseMigrationEvents,
  PARSER_LIMITS,
  type RawTableEvent
} from './migration-scan';
import { WRITER_SCAN_LIMITS } from './writer-scan';
import { guessRuntimeForm, loadGoModules, scanMainCandidates } from './go-scan';
import {
  scanAsyncCapture,
  scanBootstrapBackgroundTasks,
  scanPlatformStoreWriters,
  scanTickerLoops,
  scanWakeSignals,
  type WriterCandidate
} from './writer-scan';
import {
  scanComposeVolumes,
  scanFileStoreSites,
  type FileSourceCandidate
} from './file-source-scan';
import type {
  FileSourceEntry,
  LedgerEntry,
  LedgerFile,
  LedgerLayer,
  LedgerScope,
  ModuleEntry,
  ScanFacts,
  SourceSummary,
  TableEntry,
  ToolEntry,
  WriterEntry
} from './types';
import { SCANNER_VERSION } from './types';
import { applyOverrides, type OverrideSet } from '../manual-overrides';

export interface BuildInput {
  readonly sourceRoot: string;
  readonly outRoot: string;
  readonly overrides: OverrideSet;
  /** Optional fixed date stamp so builds are reproducible; never Date.now(). */
  readonly stamp?: string | undefined;
}

export interface BuildResult {
  readonly files: LedgerFile[];
  readonly summary: Record<string, number>;
}

/** Best-effort domain guess from table naming conventions (scan layer). */
export function guessTableDomain(name: string): string {
  const rules: readonly [RegExp, string][] = [
    [/^tenants?$|^tenant_/, 'tenant'],
    [
      /^users?$|^user_|^roles?$|^role_|^permissions?$|^teams?$|^team_|^org_|^platform_enterprise|^platform_login|^service_accounts?$|^member_delivery/,
      'identity'
    ],
    [/^model_/, 'modelhub'],
    [/^gateway_|^usage|^agent_usage|^billing_|^provider_bills|^monthly_quotas/, 'metering'],
    [/^collaboration/, 'collaboration'],
    [/^runtime_/, 'collaboration-runtime'],
    [/^matter_/, 'matter'],
    [/^agents?$|^agent_|^aaas_/, 'agent-lifecycle'],
    [/^plugin_/, 'plugin-platform'],
    [/^skill_/, 'skills'],
    [/^knowledge_|^embedded_knowledge/, 'knowledge'],
    [/^memory|^core_memory/, 'memory'],
    [/^documents?$|^document_|^office_/, 'document'],
    [/^sandbox_|^tl_claw_/, 'sandbox'],
    [/^audit_/, 'audit'],
    [/^automation_/, 'automation'],
    [/^asr_/, 'asr'],
    [/^observability_/, 'observability'],
    [/^notifications?$|^notification_|^channel_outbound|^channel_inbound/, 'channels'],
    [/^branding/, 'branding'],
    [/^tags?$|^tag_/, 'tags'],
    [/^websearch/, 'websearch'],
    [/^evaluation_/, 'evaluation'],
    [/^experimentation_/, 'experimentation'],
    [/^recruitment/, 'recruitment'],
    [/^business_case/, 'business-case'],
    [/^capability_conversion/, 'capability-conversion'],
    [
      /^compute_nodes?$|^scheduling_queue$|^instance_routes$|^agent_instances$|^legacy_runtime/,
      'legacy-instances'
    ],
    [/^webhook/, 'webhooks']
  ];
  for (const [pattern, domain] of rules) {
    if (pattern.test(name)) return domain;
  }
  return 'unknown';
}

function scanFacts(
  category: string,
  domain: string,
  needsReview: boolean,
  notes: readonly string[]
): ScanFacts {
  return { category, domain, needsReview, notes };
}

const DEFAULT_LEDGER: LedgerLayer = {
  disposition: 'unresolved',
  status: 'discovered',
  rationale: 'scan candidate recorded; human disposition pending',
  openQuestions: ['no reviewed disposition yet — scan candidate, not a migration decision'],
  provenance: 'scan-default'
};

/** Note marker tying a table entry to a migration with unparseable table DDL. */
const RESIDUE_MARKER = 'could not turn into events';

export function buildLedgers(input: BuildInput): BuildResult {
  const sourceRoot = assertSafeSourceRoot(input.sourceRoot, input.outRoot);
  assertSafeOutRoot(input.outRoot, input.sourceRoot);
  const files = walkFiles(sourceRoot, { filter: isReadableSource });

  const toolEntries = buildToolLedger(files, input.overrides);
  const tableEntries = buildTableLedger(files, input.overrides);
  const writerEntries = buildWriterLedger(files, input.overrides);
  const fileSourceEntries = buildFileSourceLedger(sourceRoot, files, input.overrides);

  const ledgers: LedgerFile[] = [
    finalizeLedger('tool-coverage', toolEntries, sourceRoot, input.stamp, TOOL_METHOD_NOTES),
    finalizeLedger('table-coverage', tableEntries, sourceRoot, input.stamp, [...PARSER_LIMITS]),
    finalizeLedger('writer-coverage', writerEntries, sourceRoot, input.stamp, [
      ...WRITER_SCAN_LIMITS
    ]),
    finalizeLedger(
      'file-source-coverage',
      fileSourceEntries,
      sourceRoot,
      input.stamp,
      FILE_SOURCE_METHOD_NOTES
    )
  ];
  return {
    files: ledgers,
    summary: {
      toolEntries: toolEntries.length,
      tableEntries: tableEntries.length,
      writerEntries: writerEntries.length,
      fileSourceEntries: fileSourceEntries.length
    }
  };
}

const TOOL_METHOD_NOTES: readonly string[] = [
  'main-package detection: /^package main\\b/ on *.go files; non-main packages are ignored',
  'categories come from directory position: backend/cmd, plugins/builtin, plugins/tools, plugins/sdk, testdata/fixture, .local, .codex-docs-release',
  'runtime form is a naming heuristic; the manual layer corrected tlaic-agent-dataize and tlaic-package-conformance from the earlier "worker" classification to one-shot/check CLIs',
  'file counts are scan candidates, not production artifact counts: plugin mains, SDK examples, fixtures and scratch copies are all retained'
];

const FILE_SOURCE_METHOD_NOTES: readonly string[] = [
  'only source files and compose volume stanzas are read; live config files, secrets and data volumes are never opened (M01a boundary)',
  'store sites are pinned to the file paths named in the M01a brief; other filesystem touches exist but are not enumerated by this scan'
];

function finalizeLedger(
  scope: LedgerScope,
  entries: readonly LedgerEntry[],
  sourceRoot: string,
  stamp: string | undefined,
  methodNotes: readonly string[]
): LedgerFile {
  const sorted = [...entries].sort(compareId);
  const ledgerDigest = createHash('sha256')
    .update(sorted.map((entry) => `${entry.id}:${entry.source.digest}`).join('\n'))
    .digest('hex');
  const summary: SourceSummary = {
    rootName: path.basename(sourceRoot),
    scannedAtNote:
      stamp ?? 'regenerated without stamp; see docs/verification/M01a.md for run dates',
    counts: countBy(sorted),
    ledgerDigest
  };
  return {
    schemaVersion: 1,
    scannerVersion: SCANNER_VERSION,
    scope,
    sourceSummary: summary,
    methodNotes,
    entries: sorted
  };
}

function countBy(entries: readonly LedgerEntry[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const entry of entries) {
    counts[entry.kind] = (counts[entry.kind] ?? 0) + 1;
  }
  const extra: Record<string, number> = {};
  for (const entry of entries) {
    if (entry.kind === 'tool') {
      const category = entry.tool.category;
      extra[`tool.category:${category}`] = (extra[`tool.category:${category}`] ?? 0) + 1;
    }
    if (entry.kind === 'table') {
      const state = entry.table.finalState;
      extra[`table.finalState:${state}`] = (extra[`table.finalState:${state}`] ?? 0) + 1;
      extra[`table.set:${entry.table.migrationSetLabel}`] =
        (extra[`table.set:${entry.table.migrationSetLabel}`] ?? 0) + 1;
      if (entry.scan.notes.some((note) => note.includes(RESIDUE_MARKER))) {
        extra['table.entriesWithParserResidue'] =
          (extra['table.entriesWithParserResidue'] ?? 0) + 1;
      }
    }
  }
  return { ...counts, ...extra };
}

function compareId(left: LedgerEntry, right: LedgerEntry): number {
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function buildToolLedger(files: readonly ScannedFile[], overrides: OverrideSet): LedgerEntry[] {
  const modules = loadGoModules(files);
  const mains = scanMainCandidates(files, modules);
  const mainCountByModule = new Map<string, number>();
  for (const main of mains) {
    mainCountByModule.set(main.modulePath, (mainCountByModule.get(main.modulePath) ?? 0) + 1);
  }
  const entries: LedgerEntry[] = [];
  for (const module of modules) {
    const id = `module:${module.dir || '(root)'}`;
    const layer = applyOverrides(id, DEFAULT_LEDGER, overrides);
    const moduleEntry: ModuleEntry = {
      id,
      kind: 'module',
      source: {
        path: module.dir === '' ? 'go.mod' : `${module.dir}/go.mod`,
        digest: module.digest
      },
      scan: scanFacts('go-module', 'build', false, [
        `module path ${module.modulePath}`,
        module.dir.startsWith('.local/') || module.dir.startsWith('.codex-docs-release/')
          ? 'scratch/snapshot copy, not a production module'
          : 'source-tree module'
      ]),
      ledger: layer,
      module: {
        modulePath: module.modulePath,
        mainCount: mainCountByModule.get(module.modulePath) ?? 0
      }
    };
    entries.push(moduleEntry);
  }
  for (const main of mains) {
    const id = `tool:${main.dir}`;
    const layer = applyOverrides(id, DEFAULT_LEDGER, overrides, `category:${main.category}`);
    const toolEntry: ToolEntry = {
      id,
      kind: 'tool',
      source: { path: main.relativePath, digest: main.digest, symbol: 'package main', line: 1 },
      scan: scanFacts(main.category, guessToolDomain(main.dir), false, [
        `scan-layer runtime form guess: ${guessRuntimeForm(main.dir, main.category)}`,
        main.basenameCollision
          ? 'directory basename collides with another main under a different module — identity is the full path'
          : 'unique directory basename',
        main.modulePath === ''
          ? 'no owning go.mod found above this entry'
          : `owned by module ${main.modulePath}`
      ]),
      ledger: layer,
      tool: {
        category: main.category,
        runtimeForm: guessRuntimeForm(main.dir, main.category),
        modulePath: main.modulePath === '' ? undefined : main.modulePath,
        basenameCollision: main.basenameCollision
      }
    };
    entries.push(toolEntry);
  }
  return entries;
}

function guessToolDomain(dir: string): string {
  if (dir.startsWith('backend/cmd/')) return 'backend-services-and-cli';
  if (dir.startsWith('plugins/builtin/')) return 'builtin-plugins';
  if (dir.startsWith('plugins/tools/')) return 'plugin-tooling';
  if (dir.startsWith('plugins/sdk/')) return 'plugin-sdk';
  return 'scratch-or-fixture';
}

function buildTableLedger(files: readonly ScannedFile[], overrides: OverrideSet): LedgerEntry[] {
  const migrations = loadMigrations(files);
  // Group migration files into SETS first: only backend/migrations is the
  // production sequence. Same-named tables or migration files in other sets
  // never share a lifecycle or an identity with production.
  const migrationsBySet = new Map<string, typeof migrations>();
  for (const migration of migrations) {
    const bucket = migrationsBySet.get(migration.setDir) ?? [];
    bucket.push(migration);
    migrationsBySet.set(migration.setDir, bucket);
  }
  const digestByPath = new Map(
    migrations.map((migration) => [migration.file.relativePath, migration.file.digest])
  );
  const residueByPath = new Map(
    migrations
      .filter((migration) => migration.residueHeads.length > 0)
      .map((migration) => [migration.file.relativePath, migration.residueHeads])
  );

  const entries: LedgerEntry[] = [];
  for (const [setDir, setMigrations] of [...migrationsBySet.entries()].sort((a, b) =>
    a[0] < b[0] ? -1 : 1
  )) {
    const label = setMigrations[0]?.setLabel ?? 'unknown';
    const events: RawTableEvent[] = [];
    for (const migration of setMigrations) {
      events.push(...parseMigrationEvents(migration));
    }
    const lifecycles = foldLifecycles(events);
    const unknownSet = label === 'unknown' || label === 'hidden-copy';
    for (const [name, lifecycle] of [...lifecycles.entries()].sort((a, b) =>
      a[0] < b[0] ? -1 : 1
    )) {
      // Production keeps the bare table id (existing override rules and docs
      // address it); every other set is namespaced by its migrations dir.
      const id = label === 'production' ? `table:${name}` : `table:${setDir}::${name}`;
      // Table-name key rules speak about production data; non-production
      // entries must not inherit those dispositions.
      const layer = applyOverrides(
        id,
        DEFAULT_LEDGER,
        overrides,
        label === 'production' ? name : undefined
      );
      const domain = guessTableDomain(name);
      const notes: string[] = [
        `${lifecycle.events.length} lifecycle event(s) across ${new Set(lifecycle.events.map((event) => event.migration)).size} migration file(s)`
      ];
      if (label !== 'production') {
        notes.push(
          `migration set ${setDir} (${label}) — folded separately; NOT part of the production backend/migrations sequence`
        );
      }
      if (unknownSet) {
        notes.push(
          'unknown migration set scope — verify what this sequence belongs to before using it'
        );
      }
      if (lifecycle.aliases.length > 0) notes.push(`renamed from: ${lifecycle.aliases.join(', ')}`);
      const residueFiles = [...new Set(lifecycle.events.map((event) => event.migration))].filter(
        (file) => residueByPath.has(file)
      );
      for (const file of residueFiles) {
        notes.push(
          `migration ${file} contains table DDL the parser could not turn into events — lifecycle may be incomplete`
        );
      }
      const needsReview = lifecycle.needsReview || unknownSet || residueFiles.length > 0;
      if (lifecycle.needsReview) {
        notes.push(
          'needs_review: conditional or dynamic DDL in the chain — verify against a live schema before counting'
        );
      }
      const digestSource = lifecycle.events[0]?.migration;
      const tableEntry: TableEntry = {
        id,
        kind: 'table',
        source: {
          // The real repository-relative path of the first event's file —
          // never a reconstructed backend/migrations/<basename> path.
          path: digestSource ?? `${setDir}/unknown`,
          digest:
            digestSource !== undefined ? (digestByPath.get(digestSource) ?? 'unknown') : 'unknown',
          line: 1
        },
        scan: scanFacts(`table-${lifecycle.finalState}`, domain, needsReview, notes),
        ledger: layer,
        table: {
          name,
          aliases: lifecycle.aliases,
          events: lifecycle.events.map((event) => ({
            migration: event.migration,
            op: event.op,
            head: event.head,
            needsReview: event.needsReview,
            reason: event.reason
          })),
          finalState: lifecycle.finalState,
          domain,
          migrationSet: setDir,
          migrationSetLabel: label
        }
      };
      entries.push(tableEntry);
    }
  }
  return entries;
}

function buildWriterLedger(files: readonly ScannedFile[], overrides: OverrideSet): LedgerEntry[] {
  const candidates: WriterCandidate[] = [
    ...scanBootstrapBackgroundTasks(files),
    ...scanTickerLoops(files),
    ...scanAsyncCapture(files),
    ...scanPlatformStoreWriters(files),
    ...scanWakeSignals(files)
  ];
  // A ticker inside the async-capture file is already covered by the
  // async-capture entry; drop the duplicate ticker candidate.
  const asyncCaptureFiles = new Set(
    candidates
      .filter((candidate) => candidate.form === 'async-capture-flush')
      .map((candidate) => candidate.relativePath)
  );
  const entries: LedgerEntry[] = [];
  for (const candidate of candidates) {
    if (candidate.form === 'module-ticker-loop' && asyncCaptureFiles.has(candidate.relativePath))
      continue;
    const id = candidate.id;
    const layer = applyOverrides(id, DEFAULT_LEDGER, overrides, `form:${candidate.form}`);
    const writerEntry: WriterEntry = {
      id,
      kind: 'writer',
      source: {
        path: candidate.relativePath,
        digest: candidate.digest,
        symbol: candidate.symbol,
        line: candidate.line
      },
      scan: scanFacts(candidate.form, 'runtime', false, candidate.notes),
      ledger: layer,
      writer: {
        form: candidate.form,
        conditional: candidate.conditional,
        tables: candidate.tables,
        process: guessProcess(candidate.relativePath)
      }
    };
    entries.push(writerEntry);
  }
  return entries;
}

function guessProcess(relativePath: string): string {
  if (relativePath.startsWith('backend/internal/bootstrap/apiprocess/')) return 'tlaic-api';
  if (relativePath.startsWith('backend/internal/modules/gateway/')) return 'tlaic-gateway';
  if (relativePath.startsWith('backend/internal/modules/')) return 'tlaic-api (module)';
  if (relativePath.startsWith('backend/internal/platform/')) return 'tlaic-api (platform)';
  return 'unknown';
}

function buildFileSourceLedger(
  sourceRoot: string,
  files: readonly ScannedFile[],
  overrides: OverrideSet
): LedgerEntry[] {
  const candidates: FileSourceCandidate[] = [
    ...scanFileStoreSites(files),
    ...scanComposeVolumes(files, (relativePath) => readTargetedFile(sourceRoot, relativePath))
  ];
  const entries: LedgerEntry[] = [];
  for (const candidate of candidates) {
    const layer = applyOverrides(candidate.id, DEFAULT_LEDGER, overrides);
    const entry: FileSourceEntry = {
      id: candidate.id,
      kind: 'file-source',
      source: {
        path: candidate.relativePath,
        digest: candidate.digest,
        symbol: candidate.symbol,
        line: candidate.line
      },
      scan: scanFacts(candidate.form, 'storage', false, candidate.notes),
      ledger: layer,
      fileSource: {
        form: candidate.form,
        rootHint: candidate.rootHint,
        userBytes: candidate.userBytes
      }
    };
    entries.push(entry);
  }
  return entries;
}
