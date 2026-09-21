// Scans the legacy backend for background/asynchronous database writers.
//
// Four scan surfaces, all textual (no Go toolchain):
//  1. bundle.go `backgroundTasks = append(...)` registrations — conditional
//     ones are detected by indentation depth;
//  2. NewTicker loops in non-test backend Go files;
//  3. known async-capture types (AsyncLLMPayloadCapture) with flush tickers;
//  4. SQL write statements in platform integration stores plus pg_notify
//     emitters (wake signals, listed separately from business writers).
//
// Classification into business writer / diagnostics observer / request-scoped
// / dormant is a human ledger decision recorded in manual overrides; the
// scanner only reports how each candidate is driven.

import { readFileSync } from 'node:fs';
import type { ScannedFile } from './fs-scan';
import type { WriterForm } from './types';

export interface WriterCandidate {
  readonly id: string;
  readonly relativePath: string;
  readonly digest: string;
  readonly line: number;
  readonly symbol: string;
  readonly form: WriterForm;
  readonly conditional: boolean;
  /** Table names visible in nearby INSERT/UPDATE/DELETE text, when any. */
  readonly tables: readonly string[];
  readonly notes: readonly string[];
}

interface SourceText {
  readonly relativePath: string;
  readonly digest: string;
  readonly lines: readonly string[];
}

function toText(file: ScannedFile): SourceText {
  return {
    relativePath: file.relativePath,
    digest: file.digest,
    lines: readFileSync(file.absolutePath, 'utf8').split('\n')
  };
}

const RUN_SYMBOL =
  /[A-Za-z_][\w.]*\.(Run[A-Za-z]*|run[A-Za-z]*)\s*\(|runManagedPluginRecovery\s*\(/;

/** Declared limits of the textual writer scan (surfaced in the ledger). */
export const WRITER_SCAN_LIMITS: readonly string[] = [
  'detection is textual: backgroundTasks registrations in bundle.go, time.NewTicker loops in non-test backend Go, known async-capture types, one targeted platform store file, and pg_notify call sites',
  'a registration nested deeper than the function body, or preceded by an if-guard at the same depth, is flagged conditional',
  'tables[] lists names visible in INSERT/UPDATE/DELETE text at the site; absence does not prove absence of writes',
  'business writers vs diagnostics observers vs request-scoped async are NOT separated automatically — that classification is a manual ledger decision recorded per entry',
  'request-scoped per-connection goroutines without tickers are not discovered by this scan; the M01a brief anchors (AsyncLLMPayloadCapture, control_store) are pinned explicitly'
];

function symbolFrom(lines: readonly string[], startLine: number): string {
  const window: string[] = [];
  for (let index = startLine; index < Math.min(startLine + 8, lines.length); index += 1) {
    window.push(lines[index] ?? '');
    const text = window.join(' ');
    const match = RUN_SYMBOL.exec(text);
    if (match) {
      const symbol = match[0].replace(/\s*\($/, '').trim();
      if (symbol.endsWith('.Run') || symbol.endsWith('.run') || symbol.includes('Run'))
        return symbol;
    }
  }
  const joined = window.join(' ');
  const fallback =
    /[A-Za-z_][\w.]*(?:Recovery|Reconciler|Dispatcher|Wake|Lifecycle|Projection|Settlements|Sources|Installer|Sweeper)/.exec(
      joined
    );
  return fallback?.[0] ?? 'unresolved-symbol';
}

/** Indentation (in tabs) of a line — Go sources in this repo use tabs. */
function indentDepth(line: string): number {
  let depth = 0;
  while (line[depth] === '\t') depth += 1;
  return depth;
}

export function scanBootstrapBackgroundTasks(files: readonly ScannedFile[]): WriterCandidate[] {
  const results: WriterCandidate[] = [];
  for (const file of files) {
    if (file.relativePath !== 'backend/internal/bootstrap/apiprocess/bundle.go') continue;
    const text = toText(file);
    text.lines.forEach((line, index) => {
      if (!/^backgroundTasks = append\(backgroundTasks, func\(\) \{/.test(line.trim())) return;
      // Registrations nested under an if-guard (deeper indentation) are kept
      // and flagged conditional — they are still writers when the guard passes.
      const conditional = isGuardedRegistration(text.lines, index);
      results.push({
        id: `writer:backend/internal/bootstrap/apiprocess/bundle.go#L${index + 1}`,
        relativePath: text.relativePath,
        digest: text.digest,
        line: index + 1,
        symbol: symbolFrom(text.lines, index),
        form: 'bootstrap-background-task',
        conditional,
        tables: [],
        notes: [
          'explicit backgroundTasks registration in API process bootstrap',
          conditional ? 'registration guarded by a nil/feature check' : 'unconditional registration'
        ]
      });
    });
  }
  return results;
}

function isGuardedRegistration(lines: readonly string[], index: number): boolean {
  // The registration is conditional when the enclosing lines immediately
  // before it open a guard (if X != nil {) at one indent less than a nested
  // registration, or when the append itself sits at a deeper indent.
  const line = lines[index] ?? '';
  const depth = indentDepth(line);
  if (depth > 1) return true;
  for (let back = 1; back <= 4; back += 1) {
    const previous = lines[index - back];
    if (previous === undefined) break;
    const previousDepth = indentDepth(previous);
    if (previousDepth < depth) break;
    if (previousDepth === depth && /\bif\b.*\{\s*$/.test(previous)) return true;
  }
  return false;
}

const TICKER_SKIP = /_test\.go$/;

export function scanTickerLoops(files: readonly ScannedFile[]): WriterCandidate[] {
  const results: WriterCandidate[] = [];
  for (const file of files) {
    if (!file.relativePath.startsWith('backend/')) continue;
    if (!file.relativePath.endsWith('.go') || TICKER_SKIP.test(file.relativePath)) continue;
    const text = toText(file);
    text.lines.forEach((line, index) => {
      if (!/\bNewTicker\s*\(/.test(line)) return;
      const enclosing = enclosingFunction(text.lines, index);
      results.push({
        id: `writer:${file.relativePath}#L${index + 1}`,
        relativePath: text.relativePath,
        digest: text.digest,
        line: index + 1,
        symbol: enclosing,
        form: 'module-ticker-loop',
        conditional: false,
        tables: [],
        notes: ['time.NewTicker loop discovered by static scan']
      });
    });
  }
  results.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return results;
}

/** Finds the nearest preceding `func (...)` declaration line. */
function enclosingFunction(lines: readonly string[], index: number): string {
  for (let back = index; back >= Math.max(0, index - 400); back -= 1) {
    const line = lines[back] ?? '';
    if (/^func\s+(\([^)]*\)\s*)?[A-Za-z_][\w]*/.test(line)) {
      return line.trim().replace(/\{$/, '').trim();
    }
  }
  return 'unknown-function';
}

/** Async capture types with their own flush loop (LLM payload capture). */
export function scanAsyncCapture(files: readonly ScannedFile[]): WriterCandidate[] {
  const results: WriterCandidate[] = [];
  for (const file of files) {
    if (file.relativePath !== 'backend/internal/modules/gateway/service/llm_payload_capture.go')
      continue;
    const text = toText(file);
    text.lines.forEach((line, index) => {
      const match = /^type\s+(Async\w+Capture)\s+struct/.exec(line);
      if (!match) return;
      results.push({
        id: `writer:${file.relativePath}#${match[1]}`,
        relativePath: text.relativePath,
        digest: text.digest,
        line: index + 1,
        symbol: match[1] ?? '',
        form: 'async-capture-flush',
        conditional: false,
        tables: [],
        notes: [
          'request-level async persistence isolated from the inference path, own flush ticker'
        ]
      });
    });
  }
  return results;
}

/**
 * Platform store writes (harness control-store lease writes) — targeted at
 * the file named in the M01a brief so the registration stays stable.
 */
export function scanPlatformStoreWriters(files: readonly ScannedFile[]): WriterCandidate[] {
  const results: WriterCandidate[] = [];
  for (const file of files) {
    if (file.relativePath !== 'backend/internal/platform/harnessintegration/control_store.go')
      continue;
    const text = toText(file);
    const tables = new Set<string>();
    text.lines.forEach((line) => {
      const match = /\b(?:INSERT INTO|UPDATE|DELETE FROM)\s+([a-z_][\w]*)/gi.exec(line);
      if (match?.[1]) tables.add(match[1].toLowerCase());
    });
    results.push({
      id: `writer:${file.relativePath}#ControlStore`,
      relativePath: text.relativePath,
      digest: text.digest,
      line: 22,
      symbol: 'ControlStore',
      form: 'platform-store-write',
      conditional: false,
      tables: [...tables].sort(),
      notes: ['runtime mode control state and lease writes on the harness integration path']
    });
  }
  return results;
}

/** pg_notify emitters — wake signals, kept apart from business writers. */
export function scanWakeSignals(files: readonly ScannedFile[]): WriterCandidate[] {
  const results: WriterCandidate[] = [];
  for (const file of files) {
    if (!file.relativePath.startsWith('backend/')) continue;
    if (!file.relativePath.endsWith('.go') || TICKER_SKIP.test(file.relativePath)) continue;
    const text = toText(file);
    text.lines.forEach((line, index) => {
      const match = /\bpg_notify\s*\(\s*([^,)]+)/.exec(line);
      if (!match) return;
      const channel = match[1]?.trim() ?? '';
      results.push({
        id: `writer:${file.relativePath}#L${index + 1}`,
        relativePath: text.relativePath,
        digest: text.digest,
        line: index + 1,
        symbol: enclosingFunction(text.lines, index),
        form: 'wake-signal',
        conditional: false,
        tables: [],
        notes: [`pg_notify channel expression: ${channel.slice(0, 80)}`]
      });
    });
  }
  results.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return results;
}
