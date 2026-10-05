// M01a migration ledger tests. Everything runs against a legacy-mini fixture
// materialized into an exclusive temp directory — no Go files live in this
// repository, no real config/secret/database/volume is touched, and passing
// these fixture cases does NOT constitute real data-migration acceptance
// (that requires the M01b isolated rehearsal).

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { writeLegacyMini } from './legacy-mini-fixture';
import { buildLedgers } from '../../scripts/migrate-data/lib/build';
import {
  assertSafeOutRoot,
  assertSafeSourceRoot,
  readTargetedFile
} from '../../scripts/migrate-data/lib/fs-scan';
import { M01A_OVERRIDES } from '../../scripts/migrate-data/manual-overrides';
import { runScan } from '../../scripts/migrate-data/scan-ledger';
import { runValidate } from '../../scripts/migrate-data/validate-ledger';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// tsx's exports map blocks require.resolve of its dist entry, but Node can
// still execute the file by path.
const TSX_CLI = path.join(REPO_ROOT, 'node_modules/tsx/dist/cli.mjs');

interface Mini {
  readonly source: string;
  readonly out: string;
}

/** Materializes a fresh legacy-mini and returns source/out temp dirs. */
function makeMini(): Mini {
  const base = mkdtempSync(path.join(tmpdir(), 'm01a-'));
  const source = path.join(base, 'legacy-mini');
  const out = path.join(base, 'ledger-out');
  writeLegacyMini(source);
  mkdirSync(out, { recursive: true });
  return { source, out };
}

function build(mini: Mini, overrides = M01A_OVERRIDES): ReturnType<typeof buildLedgers> {
  return buildLedgers({
    sourceRoot: mini.source,
    outRoot: mini.out,
    overrides: { rules: overrides }
  });
}

function writeLedgers(mini: Mini, files: ReturnType<typeof buildLedgers>['files']): void {
  for (const file of files) {
    writeFileSync(path.join(mini.out, `${file.scope}.json`), `${JSON.stringify(file, null, 2)}\n`);
  }
}

function loadLedger(mini: Mini, scope: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(mini.out, `${scope}.json`), 'utf8')) as Record<
    string,
    unknown
  >;
}

function saveLedger(mini: Mini, scope: string, ledger: Record<string, unknown>): void {
  writeFileSync(path.join(mini.out, `${scope}.json`), `${JSON.stringify(ledger, null, 2)}\n`);
}

/** runValidate with stderr captured, so tests can assert exact violation codes. */
async function validate(
  mini: Mini,
  checkout: string = REPO_ROOT,
  overrides?: readonly unknown[]
): Promise<{ code: number; output: string }> {
  const chunks: string[] = [];
  const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    chunks.push(args.map(String).join(' '));
  });
  try {
    const code = await runValidate(
      ['--source', mini.source, '--ledger', mini.out, '--checkout', checkout],
      { overrides: overrides as never }
    );
    return { code, output: chunks.join('\n') };
  } finally {
    spy.mockRestore();
  }
}

const byId = (entries: readonly Record<string, unknown>[], id: string): Record<string, unknown> => {
  const found = entries.find((entry) => entry['id'] === id);
  if (found === undefined) throw new Error(`entry ${id} not found`);
  return found;
};

describe('scan determinism and stable ordering', () => {
  it('produces byte-identical ledgers on repeated scans of an unchanged tree', () => {
    const mini = makeMini();
    const first = build(mini);
    const second = build(mini);
    expect(JSON.stringify(second)).toEqual(JSON.stringify(first));
  });

  it('sorts entries strictly by stable id in every ledger', () => {
    const mini = makeMini();
    for (const file of build(mini).files) {
      const ids = file.entries.map((entry) => entry.id);
      const sorted = [...ids].sort();
      expect(ids).toEqual(sorted);
      expect(new Set(ids).size).toEqual(ids.length);
    }
  });
});

describe('tool scan: categories, modules, basename collisions', () => {
  it('classifies commands, plugins, scratch and snapshot copies separately', () => {
    const mini = makeMini();
    const toolLedger = build(mini).files.find((file) => file.scope === 'tool-coverage');
    expect(toolLedger).toBeDefined();
    const entries = toolLedger?.entries ?? [];
    const categories = new Map(
      entries.map((entry) => [entry.id, entry.kind === 'tool' ? entry.tool.category : undefined])
    );
    expect(categories.get('tool:backend/cmd/tlaic-api')).toEqual('backend-command');
    expect(categories.get('tool:plugins/builtin/channel/demo/cmd/plugin')).toEqual(
      'builtin-plugin'
    );
    expect(categories.get('tool:plugins/tools/cmd/conformance')).toEqual('plugin-tool-cli');
    expect(categories.get('tool:.local/probe')).toEqual('local-scratch');
    expect(categories.get('tool:.codex-docs-release/backend/cmd/tlaic-api')).toEqual(
      'release-snapshot'
    );
    // Non-main packages are not candidates.
    expect(
      entries.some(
        (entry) => entry.id === 'tool:backend/internal/modules/orchestration/repository/postgres'
      )
    ).toBe(false);
    // Files merely ENDING in main.go (scratch diagnostics) are not candidates.
    expect(entries.some((entry) => entry.id === 'tool:.local/probe/diagnose-main')).toBe(false);
    expect(entries.filter((entry) => entry.id.startsWith('tool:.local/')).length).toEqual(1);
  });

  it('keeps same-basename mains under different modules as distinct ids', () => {
    const mini = makeMini();
    const toolLedger = build(mini).files.find((file) => file.scope === 'tool-coverage');
    const entries = (toolLedger?.entries ?? []) as unknown as Record<string, unknown>[];
    const api = byId(entries, 'tool:backend/cmd/tlaic-api');
    const snapshot = byId(entries, 'tool:.codex-docs-release/backend/cmd/tlaic-api');
    expect(api['tool']).toMatchObject({ modulePath: 'tlaic/backend', basenameCollision: true });
    expect(snapshot['tool']).toMatchObject({
      modulePath: 'tlaic/backend-release',
      basenameCollision: true
    });
  });

  it('records go.mod modules with their main counts', () => {
    const mini = makeMini();
    const toolLedger = build(mini).files.find((file) => file.scope === 'tool-coverage');
    const modules = (toolLedger?.entries ?? []).filter((entry) => entry.kind === 'module');
    const paths = modules.map((entry) => entry.module?.modulePath).sort();
    expect(paths).toEqual([
      'tlaic/backend',
      'tlaic/backend-release',
      'tlaic/plugins/channel-demo',
      'tlaic/plugins/tools'
    ]);
    const backend = modules.find((entry) => entry.id === 'module:backend');
    expect(backend?.module?.mainCount).toEqual(3);
  });
});

describe('table lifecycle folding', () => {
  const tableLedgerOf = (mini: Mini): Record<string, unknown>[] =>
    (build(mini).files.find((file) => file.scope === 'table-coverage')?.entries ??
      []) as unknown as Record<string, unknown>[];

  it('folds create -> rename -> drop into one dropped table with an alias', () => {
    const members = byId(tableLedgerOf(makeMini()), 'table:members');
    expect(members['table']).toMatchObject({ finalState: 'dropped' });
    expect((members['table'] as Record<string, unknown>)['aliases']).toEqual(['users']);
  });

  it('treats drop-then-recreate as live', () => {
    const droppedAgain = byId(tableLedgerOf(makeMini()), 'table:dropped_again');
    expect((droppedAgain['table'] as Record<string, unknown>)['finalState']).toEqual('live');
  });

  it('flags dynamic EXECUTE format creates as needs_review', () => {
    const dyn = byId(tableLedgerOf(makeMini()), 'table:dyn_things');
    expect((dyn['table'] as Record<string, unknown>)['finalState']).toEqual('live');
    expect(dyn['scan']).toMatchObject({ needsReview: true });
  });

  it('marks CREATE TEMP tables as migration-scope temp state', () => {
    const temp = byId(tableLedgerOf(makeMini()), 'table:tmp_seed');
    expect((temp['table'] as Record<string, unknown>)['finalState']).toEqual('temp');
  });

  it('records guarded renames under the final name with needs_review', () => {
    const tiers = byId(tableLedgerOf(makeMini()), 'table:model_price_tiers');
    const table = tiers['table'] as Record<string, unknown>;
    expect(table['finalState']).toEqual('live');
    expect(table['aliases']).toEqual(['model_price']);
    expect(tiers['scan']).toMatchObject({ needsReview: true });
  });
});

describe('migration set separation (second-round review)', () => {
  const tableLedgerOf = (mini: Mini): Record<string, unknown>[] =>
    (build(mini).files.find((file) => file.scope === 'table-coverage')?.entries ??
      []) as unknown as Record<string, unknown>[];

  const sha256OfFile = (absolute: string): string =>
    createHash('sha256').update(readFileSync(absolute)).digest('hex');

  it('a shadow migration set cannot change the production lifecycle (Codex repro)', () => {
    const entries = tableLedgerOf(makeMini());
    // Production product_rows stays live, unflagged, owned by the production set...
    const product = byId(entries, 'table:product_rows');
    expect((product['table'] as Record<string, unknown>)['finalState']).toEqual('live');
    expect((product['table'] as Record<string, unknown>)['migrationSet']).toEqual(
      'backend/migrations'
    );
    expect((product['scan'] as Record<string, unknown>)['needsReview']).toBe(false);
    // ...while the shadow set folds its OWN product_rows (dropped there, on its own).
    const shadowProduct = byId(entries, 'table:.snapshot/backend/migrations::product_rows');
    expect((shadowProduct['table'] as Record<string, unknown>)['finalState']).toEqual('dropped');
    expect((shadowProduct['table'] as Record<string, unknown>)['migrationSet']).toEqual(
      '.snapshot/backend/migrations'
    );
  });

  it('shadow-only tables carry the REAL shadow path and that exact file digest', () => {
    const mini = makeMini();
    const entries = tableLedgerOf(mini);
    const shadowOnly = byId(entries, 'table:.snapshot/backend/migrations::shadow_only');
    const source = shadowOnly['source'] as Record<string, unknown>;
    expect(source['path']).toEqual('.snapshot/backend/migrations/9999_shadow.sql');
    const absolute = path.join(mini.source, '.snapshot/backend/migrations/9999_shadow.sql');
    expect(existsSync(absolute)).toBe(true);
    expect(source['digest']).toEqual(sha256OfFile(absolute));
    // No entry anywhere claims a fabricated production path for a shadow file.
    for (const entry of entries) {
      expect((entry['source'] as Record<string, unknown>)['path']).not.toEqual(
        'backend/migrations/9999_shadow.sql'
      );
    }
  });

  it('same migration basename with different content stays two identities', () => {
    const mini = makeMini();
    const entries = tableLedgerOf(mini);
    const divergent = byId(entries, 'table:.snapshot/backend/migrations::divergent');
    const shadowDigest = (divergent['source'] as Record<string, unknown>)['digest'];
    const productionAbs = path.join(mini.source, 'backend/migrations/0002_rename.sql');
    const shadowAbs = path.join(mini.source, '.snapshot/backend/migrations/0002_rename.sql');
    // The digest corresponds to the shadow file, and differs from the production file.
    expect(shadowDigest).toEqual(sha256OfFile(shadowAbs));
    expect(shadowDigest).not.toEqual(sha256OfFile(productionAbs));
    // Production history from ITS 0002 is unaffected by the shadow copy.
    const members = byId(entries, 'table:members');
    expect((members['table'] as Record<string, unknown>)['aliases']).toEqual(['users']);
    expect((members['table'] as Record<string, unknown>)['finalState']).toEqual('dropped');
  });

  it('marks unknown migration sets unresolved but keeps their candidates', () => {
    const entries = tableLedgerOf(makeMini());
    const sdk = byId(entries, 'table:somesdk/module/migrations::sdk_things');
    expect((sdk['table'] as Record<string, unknown>)['migrationSetLabel']).toEqual('unknown');
    expect((sdk['scan'] as Record<string, unknown>)['needsReview']).toBe(true);
    expect(JSON.stringify(sdk['scan'])).toContain('unknown migration set scope');
    // Kept and namespaced, never silently hidden or merged under a bare id.
    expect(entries.some((entry) => entry['id'] === 'table:sdk_things')).toBe(false);
  });

  it('non-production entries never inherit production table-name overrides', () => {
    const mini = makeMini();
    const rules = [
      {
        match: 'product_rows',
        matchType: 'key' as const,
        layer: { disposition: 'migrate' as const, status: 'mapped' as const },
        rationale: 'test key rule'
      }
    ];
    const result = build(mini, rules);
    const entries = (result.files.find((file) => file.scope === 'table-coverage')?.entries ??
      []) as unknown as Record<string, unknown>[];
    const product = byId(entries, 'table:product_rows');
    expect((product['ledger'] as Record<string, unknown>)['provenance']).toEqual('manual');
    expect((product['ledger'] as Record<string, unknown>)['overrideRule']).toEqual(
      'key:product_rows'
    );
    const shadowProduct = byId(entries, 'table:.snapshot/backend/migrations::product_rows');
    expect((shadowProduct['ledger'] as Record<string, unknown>)['provenance']).toEqual(
      'scan-default'
    );
  });

  it('records CREATE TABLE AS SELECT result tables with needs_review', () => {
    const entries = tableLedgerOf(makeMini());
    const derived = byId(entries, 'table:derived_summary');
    expect((derived['table'] as Record<string, unknown>)['finalState']).toEqual('live');
    expect((derived['scan'] as Record<string, unknown>)['needsReview']).toBe(true);
    expect(JSON.stringify(derived['table'])).toContain('AS SELECT');
  });

  it('parses renames split across multiple lines', () => {
    const entries = tableLedgerOf(makeMini());
    const modern = byId(entries, 'table:modern_thing');
    expect((modern['table'] as Record<string, unknown>)['finalState']).toEqual('live');
    expect((modern['table'] as Record<string, unknown>)['aliases']).toEqual(['legacy_thing']);
    expect((modern['scan'] as Record<string, unknown>)['needsReview']).toBe(false);
  });

  it('keeps unparseable table DDL as residue instead of treating it as nonexistent', () => {
    const mini = makeMini();
    const tableFile = build(mini).files.find((file) => file.scope === 'table-coverage');
    expect(tableFile).toBeDefined();
    const entries = (tableFile?.entries ?? []) as unknown as Record<string, unknown>[];
    const host = byId(entries, 'table:residue_host');
    expect((host['scan'] as Record<string, unknown>)['needsReview']).toBe(true);
    expect(JSON.stringify(host['scan'])).toContain('could not turn into events');
    const summary = tableFile?.sourceSummary as unknown as Record<string, unknown>;
    const counts = summary['counts'] as Record<string, number>;
    expect(counts['table.entriesWithParserResidue']).toBeGreaterThanOrEqual(1);
    expect((tableFile?.methodNotes ?? []).join('\n')).toContain('residue');
  });

  it('never reads data dumps outside migrations directories', () => {
    const mini = makeMini();
    const serialized = JSON.stringify(build(mini).files);
    expect(serialized).not.toContain('opsdata');
    expect(serialized).not.toContain('dump.sql');
    expect(serialized).not.toContain('dump-row');
  });

  it('records full repository-relative migration paths on every event', () => {
    const entries = tableLedgerOf(makeMini());
    for (const entry of entries) {
      const events = ((entry['table'] as Record<string, unknown>)['events'] ?? []) as Record<
        string,
        unknown
      >[];
      for (const event of events) {
        const migration = String(event['migration']);
        expect(migration.split('/').length).toBeGreaterThanOrEqual(2);
      }
    }
    const members = byId(entries, 'table:members');
    const memberEvents = (members['table'] as Record<string, unknown>)['events'] as Record<
      string,
      unknown
    >[];
    expect([...new Set(memberEvents.map((event) => event['migration']))].sort()).toEqual([
      'backend/migrations/0001_init.sql',
      'backend/migrations/0002_rename.sql',
      'backend/migrations/0003_drop.sql'
    ]);
  });

  it('counts table entries per migration set label', () => {
    const mini = makeMini();
    const tableFile = build(mini).files.find((file) => file.scope === 'table-coverage');
    const counts = (tableFile?.sourceSummary as unknown as Record<string, unknown>)[
      'counts'
    ] as Record<string, number>;
    expect(counts['table']).toEqual(14);
    expect(counts['table.set:production']).toEqual(10);
    expect(counts['table.set:hidden-copy']).toEqual(3);
    expect(counts['table.set:unknown']).toEqual(1);
  });
});

describe('writer scan', () => {
  it('detects all background task registrations including the guarded one', () => {
    const mini = makeMini();
    const writers = (build(mini).files.find((file) => file.scope === 'writer-coverage')?.entries ??
      []) as unknown as Record<string, unknown>[];
    const registrations = writers.filter(
      (entry) =>
        (entry['writer'] as Record<string, unknown>)['form'] === 'bootstrap-background-task'
    );
    expect(registrations.length).toEqual(3);
    const conditional = registrations.filter(
      (entry) => (entry['writer'] as Record<string, unknown>)['conditional'] === true
    );
    expect(conditional.length).toEqual(1);
    expect(JSON.stringify(conditional[0]?.['source'])).toContain(
      'experimentationAPI.Settlements.Run'
    );
  });

  it('keeps diagnostics/wake signals separate from business writer forms', () => {
    const mini = makeMini();
    const writers = (build(mini).files.find((file) => file.scope === 'writer-coverage')?.entries ??
      []) as unknown as Record<string, unknown>[];
    const forms = new Set(
      writers.map((entry) => (entry['writer'] as Record<string, unknown>)['form'])
    );
    expect(forms.has('wake-signal')).toBe(true);
    expect(forms.has('module-ticker-loop')).toBe(true);
    expect(forms.has('platform-store-write')).toBe(true);
    expect(forms.has('async-capture-flush')).toBe(true);
    // The ticker inside the async capture file is covered by its capture entry.
    const duplicateTicker = writers.filter(
      (entry) =>
        String(entry['source'] && (entry['source'] as Record<string, unknown>)['path']).includes(
          'llm_payload_capture'
        ) && (entry['writer'] as Record<string, unknown>)['form'] === 'module-ticker-loop'
    );
    expect(duplicateTicker.length).toEqual(0);
  });

  it('extracts authoritative tables from the platform store writer', () => {
    const mini = makeMini();
    const writers = (build(mini).files.find((file) => file.scope === 'writer-coverage')?.entries ??
      []) as unknown as Record<string, unknown>[];
    const control = writers.find((entry) => String(entry['id']).includes('control_store'));
    expect((control?.['writer'] as Record<string, unknown>)['tables']).toEqual([
      'runtime_mode_control_leases',
      'runtime_mode_controls'
    ]);
  });
});

describe('file source scan', () => {
  it('records compose volumes and example config roots without touching real config', () => {
    const mini = makeMini();
    const sources = (build(mini).files.find((file) => file.scope === 'file-source-coverage')
      ?.entries ?? []) as unknown as Record<string, unknown>[];
    const forms = sources.map((entry) => (entry['fileSource'] as Record<string, unknown>)['form']);
    expect(forms.filter((form) => form === 'compose-volume').length).toEqual(3);
    expect(forms.filter((form) => form === 'config-root-default').length).toEqual(2);
    expect(forms.filter((form) => form === 'filesystem-store').length).toBeGreaterThan(0);
  });
});

describe('override layer', () => {
  it('blocks retirement approval in this batch', () => {
    const mini = makeMini();
    const result = build(mini, [
      {
        match: 'tool:backend/cmd/tlaic-api',
        matchType: 'id',
        layer: { disposition: 'retire-proposed', status: 'retired' },
        rationale: 'test'
      }
    ]);
    const toolLedger = result.files.find((file) => file.scope === 'tool-coverage');
    const api = toolLedger?.entries.find((entry) => entry.id === 'tool:backend/cmd/tlaic-api');
    expect(api?.ledger.status).toEqual('discovered');
    expect(api?.ledger.rationale).toContain('retirement blocked');
  });

  it('marks manual layers with provenance and keeps scan defaults separate', () => {
    const mini = makeMini();
    const result = build(mini, [
      {
        match: 'table:tenants',
        matchType: 'id',
        layer: { disposition: 'migrate', status: 'mapped' },
        rationale: 'test override'
      }
    ]);
    const tableLedger = result.files.find((file) => file.scope === 'table-coverage');
    const tenants = tableLedger?.entries.find((entry) => entry.id === 'table:tenants');
    const members = tableLedger?.entries.find((entry) => entry.id === 'table:members');
    expect(tenants?.ledger.provenance).toEqual('manual');
    expect(tenants?.ledger.overrideRule).toEqual('id:table:tenants');
    expect(members?.ledger.provenance).toEqual('scan-default');
  });
});

describe('validator happy path', () => {
  it('accepts freshly generated ledgers', async () => {
    const mini = makeMini();
    writeLedgers(mini, build(mini).files);
    const result = await validate(mini);
    expect(result.code).toEqual(0);
  });
});

describe('validator rejections (breaking proves the check is real)', () => {
  it('rejects a tampered source digest in the committed ledger', async () => {
    const mini = makeMini();
    writeLedgers(mini, build(mini).files);
    const ledger = loadLedger(mini, 'table-coverage');
    const entries = ledger['entries'] as Record<string, unknown>[];
    (entries[0]?.['source'] as Record<string, unknown>)['digest'] = '0'.repeat(64);
    saveLedger(mini, 'table-coverage', ledger);
    const result = await validate(mini);
    expect(result.code).not.toEqual(0);
    expect(result.output).toContain('SOURCE_DIGEST_MISMATCH');
  });

  it('rejects digest drift after the source file changes', async () => {
    const mini = makeMini();
    writeLedgers(mini, build(mini).files);
    writeFileSync(
      path.join(mini.source, 'backend/cmd/tlaic-api/main.go'),
      'package main\n\nfunc main() { changed() }\n'
    );
    const result = await validate(mini);
    expect(result.code).not.toEqual(0);
  });

  it('rejects duplicate stable ids', async () => {
    const mini = makeMini();
    writeLedgers(mini, build(mini).files);
    const ledger = loadLedger(mini, 'table-coverage');
    const entries = ledger['entries'] as Record<string, unknown>[];
    entries.push({ ...entries[0]! });
    saveLedger(mini, 'table-coverage', ledger);
    const result = await validate(mini);
    expect(result.code).not.toEqual(0);
    expect(result.output).toContain('DUPLICATE_ID');
  });

  it('rejects unexplained new scan candidates (source entry added)', async () => {
    const mini = makeMini();
    writeLedgers(mini, build(mini).files);
    mkdirSync(path.join(mini.source, 'backend/cmd/tlaic-new-tool'), { recursive: true });
    writeFileSync(
      path.join(mini.source, 'backend/cmd/tlaic-new-tool/main.go'),
      'package main\n\nfunc main() {}\n'
    );
    const result = await validate(mini);
    expect(result.code).not.toEqual(0);
    expect(result.output).toContain('SCAN_CANDIDATE_MISSING');
  });

  it('rejects stale rows after a source entry is removed', async () => {
    const mini = makeMini();
    writeLedgers(mini, build(mini).files);
    rmSync(path.join(mini.source, 'backend/cmd/tlaic-gateway'), { recursive: true });
    const result = await validate(mini);
    expect(result.code).not.toEqual(0);
    expect(result.output).toContain('LEDGER_ROW_STALE');
  });

  it('rejects unstable entry ordering', async () => {
    const mini = makeMini();
    writeLedgers(mini, build(mini).files);
    const ledger = loadLedger(mini, 'table-coverage');
    const entries = ledger['entries'] as Record<string, unknown>[];
    entries.reverse();
    saveLedger(mini, 'table-coverage', ledger);
    const result = await validate(mini);
    expect(result.code).not.toEqual(0);
    expect(result.output).toContain('ORDER_UNSTABLE');
  });

  it('rejects a silently emptied scope', async () => {
    const mini = makeMini();
    writeLedgers(mini, build(mini).files);
    saveLedger(mini, 'file-source-coverage', { scope: 'file-source-coverage', entries: [] });
    const result = await validate(mini);
    expect(result.code).not.toEqual(0);
    expect(result.output).toContain('SCOPE_EMPTIED');
  });

  it('rejects evidence-bearing statuses without anchors and dangling anchors', async () => {
    const mini = makeMini();
    const rules = [
      {
        match: 'table:tenants',
        matchType: 'id' as const,
        layer: {
          disposition: 'migrate' as const,
          status: 'fixture-verified' as const,
          evidence: ['repo:docs/does-not-exist.md']
        },
        rationale: 'test'
      },
      {
        match: 'table:model_price_tiers',
        matchType: 'id' as const,
        layer: {
          disposition: 'migrate' as const,
          status: 'fixture-verified' as const,
          evidence: []
        },
        rationale: 'test'
      }
    ];
    writeLedgers(mini, build(mini, rules).files);
    const result = await validate(mini, REPO_ROOT, rules);
    expect(result.code).not.toEqual(0);
    expect(result.output).toContain('EVIDENCE_DANGLING');
    expect(result.output).toContain('EVIDENCE_MISSING');
  });

  it('accepts an evidence anchor that exists inside the declared checkout', async () => {
    const mini = makeMini();
    const rules = [
      {
        match: 'table:tenants',
        matchType: 'id' as const,
        layer: {
          disposition: 'migrate' as const,
          status: 'fixture-verified' as const,
          evidence: ['repo:package.json']
        },
        rationale: 'test'
      }
    ];
    writeLedgers(mini, build(mini, rules).files);
    const result = await validate(mini, REPO_ROOT, rules);
    expect(result.code).toEqual(0);
  });

  it('rejects retired status approved in this batch', async () => {
    // The build already blocks 'retired' (tested in the override-layer suite);
    // this checks the validator catches it if a hand edit smuggles one in.
    const mini = makeMini();
    writeLedgers(mini, build(mini).files);
    const ledger = loadLedger(mini, 'table-coverage');
    const entries = ledger['entries'] as Record<string, unknown>[];
    const temp = byId(entries, 'table:tmp_seed');
    (temp['ledger'] as Record<string, unknown>)['status'] = 'retired';
    saveLedger(mini, 'table-coverage', ledger);
    const result = await validate(mini);
    expect(result.code).not.toEqual(0);
    expect(result.output).toContain('RETIRE_NOT_AUTHORIZED');
  });

  it('returns violations instead of throwing on malformed ledger input', async () => {
    const mini = makeMini();
    writeLedgers(mini, build(mini).files);
    // missing sourceSummary, null entry, non-array openQuestions, non-array evidence.
    const ledger = loadLedger(mini, 'writer-coverage');
    const entries = ledger['entries'] as Record<string, unknown>[];
    delete ledger['sourceSummary'];
    entries[0] = null as unknown as Record<string, unknown>;
    (entries[1]?.['ledger'] as Record<string, unknown>)['openQuestions'] = 'not-an-array';
    const thirdLayer = entries[2]?.['ledger'] as Record<string, unknown>;
    thirdLayer['status'] = 'fixture-verified';
    thirdLayer['evidence'] = 42;
    saveLedger(mini, 'writer-coverage', ledger);
    const result = await validate(mini);
    expect(result.code).not.toEqual(0);
    expect(result.output).toContain('LEDGER_SHAPE');
    expect(result.output).toContain('ENTRY_SHAPE');
    expect(result.output).toContain('LEDGER_OPEN_QUESTIONS');
    expect(result.output).toContain('EVIDENCE_SHAPE');
  });

  it('rejects evidence anchors that escape the checkout lexically or via symlink', async () => {
    const mini = makeMini();
    const base = mkdtempSync(path.join(tmpdir(), 'm01a-checkout-'));
    writeFileSync(path.join(base, 'AGENTS.md'), '# fake checkout\n');
    // §20.4: checkout identity is structural (manifest + workspace dirs).
    writeFileSync(path.join(base, 'package.json'), '{"name":"keeco"}\n');
    mkdirSync(path.join(base, 'apps'), { recursive: true });
    mkdirSync(path.join(base, 'packages'), { recursive: true });
    const escapeDir = path.join(base, 'escape');
    mkdirSync(escapeDir);
    writeFileSync(path.join(escapeDir, 'outside.txt'), 'outside\n');
    symlinkSync(path.join(escapeDir, 'outside.txt'), path.join(base, 'linked.md'));
    writeLedgers(mini, build(mini).files);
    const ledger = loadLedger(mini, 'table-coverage');
    const entries = ledger['entries'] as Record<string, unknown>[];
    const tenants = entries.find((entry) => entry['id'] === 'table:tenants');
    const ledgerLayer = tenants?.['ledger'] as Record<string, unknown>;
    ledgerLayer['status'] = 'fixture-verified';
    ledgerLayer['evidence'] = ['repo:../../outside.txt', 'repo:linked.md'];
    saveLedger(mini, 'table-coverage', ledger);
    const result = await validate(mini, base);
    expect(result.code).not.toEqual(0);
    const escapes = result.output
      .split('\n')
      .filter((line) => line.includes('EVIDENCE_ESCAPES_CHECKOUT'));
    expect(escapes.length).toEqual(2);
    rmSync(base, { recursive: true, force: true });
  });
});

describe('dangerous roots and alias isolation', () => {
  it('refuses / and $HOME as source roots', async () => {
    const mini = makeMini();
    expect(await runScan(['--source', '/', '--out', mini.out])).toEqual(2);
    const home = process.env['HOME'] ?? '/nonexistent';
    expect(await runScan(['--source', home, '--out', mini.out])).toEqual(2);
  });

  it('refuses the KeeCo checkout itself as source root', async () => {
    const mini = makeMini();
    expect(await runScan(['--source', REPO_ROOT, '--out', mini.out])).toEqual(2);
  });

  it('refuses output inside the source root, including through symlinks', async () => {
    const base = mkdtempSync(path.join(tmpdir(), 'm01a-alias-'));
    const source = path.join(base, 'legacy');
    writeLegacyMini(source);
    const out = path.join(source, 'nested', 'out');
    mkdirSync(out, { recursive: true });
    // Direct: output inside source.
    expect(() => assertSafeSourceRoot(source, out)).toThrow(/must not contain the output/);
    // Alias: source exposed under a different path, output inside the real source.
    const alias = path.join(base, 'alias-to-source');
    symlinkSync(source, alias);
    expect(() => assertSafeSourceRoot(alias, out)).toThrow(/must not contain the output/);
    expect(() => assertSafeOutRoot(path.join(alias, 'nested', 'out'), source)).toThrow(
      /must not live inside the source root/
    );
    rmSync(base, { recursive: true, force: true });
  });

  it('handles non-existent output paths by resolving the nearest existing ancestor', () => {
    const base = mkdtempSync(path.join(tmpdir(), 'm01a-missing-'));
    const source = path.join(base, 'legacy');
    writeLegacyMini(source);
    const missingOut = path.join(base, 'not-yet', 'created', 'out');
    expect(() => assertSafeOutRoot(missingOut, source)).not.toThrow();
    // ...but a non-existent output that would land inside the source is refused.
    const insideSource = path.join(source, 'would-be-out');
    expect(() => assertSafeOutRoot(insideSource, source)).toThrow(
      /must not live inside the source root/
    );
    rmSync(base, { recursive: true, force: true });
  });

  it('refuses targeted reads that follow symlinks out of the source root', () => {
    const base = mkdtempSync(path.join(tmpdir(), 'm01a-target-'));
    const source = path.join(base, 'legacy');
    writeLegacyMini(source);
    const outside = path.join(base, 'outside');
    mkdirSync(outside);
    cpSync(
      path.join(source, 'deploy/compose/docker-compose.yml'),
      path.join(outside, 'docker-compose.yml')
    );
    rmSync(path.join(source, 'deploy/compose'), { recursive: true });
    symlinkSync(outside, path.join(source, 'deploy/compose'));
    expect(() => readTargetedFile(source, 'deploy/compose/docker-compose.yml')).toThrow(
      /escaping the source root/
    );
    rmSync(base, { recursive: true, force: true });
  });
});

describe('CLI exit codes (spawned runner)', () => {
  it('scan-ledger and validate-ledger exit 0 on the happy path and non-zero on tampering', () => {
    const mini = makeMini();
    const scan = spawnSync(process.execPath, [
      TSX_CLI,
      path.join(REPO_ROOT, 'scripts/migrate-data/scan-ledger.ts'),
      '--source',
      mini.source,
      '--out',
      mini.out
    ]);
    expect(scan.status).toEqual(0);
    const good = spawnSync(process.execPath, [
      TSX_CLI,
      path.join(REPO_ROOT, 'scripts/migrate-data/validate-ledger.ts'),
      '--source',
      mini.source,
      '--ledger',
      mini.out,
      '--checkout',
      REPO_ROOT
    ]);
    expect(good.status).toEqual(0);
    const ledger = loadLedger(mini, 'tool-coverage');
    const entries = ledger['entries'] as Record<string, unknown>[];
    (entries[0]?.['source'] as Record<string, unknown>)['digest'] = 'f'.repeat(64);
    saveLedger(mini, 'tool-coverage', ledger);
    const bad = spawnSync(process.execPath, [
      TSX_CLI,
      path.join(REPO_ROOT, 'scripts/migrate-data/validate-ledger.ts'),
      '--source',
      mini.source,
      '--ledger',
      mini.out,
      '--checkout',
      REPO_ROOT
    ]);
    expect(bad.status).toEqual(1);
    expect(String(bad.stderr)).toContain('SOURCE_DIGEST_MISMATCH');
  });

  it('scan-ledger exits 2 on a dangerous source root', () => {
    const mini = makeMini();
    const result = spawnSync(process.execPath, [
      TSX_CLI,
      path.join(REPO_ROOT, 'scripts/migrate-data/scan-ledger.ts'),
      '--source',
      '/',
      '--out',
      mini.out
    ]);
    expect(result.status).toEqual(2);
    expect(String(result.stderr)).toContain('refused');
  });
});

describe('M01a override set hygiene', () => {
  it('contains no retirement approvals and only valid vocabulary', () => {
    const dispositions = new Set([
      'migrate',
      'replace',
      'archive',
      'retire-proposed',
      'unresolved'
    ]);
    const statuses = new Set([
      'discovered',
      'mapped',
      'implemented',
      'fixture-verified',
      'isolated-rehearsed',
      'production-verified',
      'retired'
    ]);
    for (const rule of M01A_OVERRIDES) {
      const layer = rule.layer as Record<string, unknown>;
      if (layer['disposition'] !== undefined)
        expect(dispositions.has(String(layer['disposition']))).toBe(true);
      if (layer['status'] !== undefined) {
        expect(statuses.has(String(layer['status']))).toBe(true);
        expect(String(layer['status'])).not.toEqual('retired');
      }
    }
  });
});
