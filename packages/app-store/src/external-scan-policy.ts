import { createHash } from 'node:crypto';

export const EXTERNAL_SCAN_POLICY = 'keeco-data-instructions-v1';
export const SCAN_LIMITS = Object.freeze({
  files: 512,
  fileBytes: 2 * 1024 * 1024,
  totalBytes: 16 * 1024 * 1024,
  outputBytes: 4 * 1024 * 1024,
  findings: 200,
  invocationMs: 30_000,
  scanMs: 120_000
});
/** Official release bytes, Darwin arm64 only. Updates require explicit policy review. */
export const ENGINE_PINS: Readonly<Record<string, string>> = Object.freeze({
  gitleaks: 'ba52fb1bfabbcde42f032afad3d6e0b19dff8ed105229a16e7caa338bbc0e84f',
  'semgrep-core': '8b0c1fa10fa70372ea64ca0dc9cf3de0fd53db9c2556f6af5f973e8df12d4995',
  'libs/libdwarf.2.dylib': '343f2a479048e8d41cd5c3e52310a5c3a2de4f1133c74579c5c06c5939b3a355',
  'libs/libev.4.dylib': '862bcbbb7c273170fe4864990efbb074f429eca11794b701a2f1b9a8a5d960d7',
  'libs/libgmp.10.dylib': 'bc6145edbeca608b4fecd4440dbbd7b27cacd55cbfd2b552b8bc333febe43b35',
  'libs/libpcre2-8.0.dylib': 'b473d326a1dc8863e527c5fbeb155b8ea1183d0eb92d9d68fbc45568cb14fc81',
  'libs/libtree-sitter.0.26.dylib':
    '573cc70ecaed2dfe7504ae729561ff556b0b7a2e8163d40ffdf4a130029169ff',
  'libs/libtree-sitter.dylib': '573cc70ecaed2dfe7504ae729561ff556b0b7a2e8163d40ffdf4a130029169ff',
  'libs/libzstd.1.dylib': '40cde10ac8415f73144109a6e4f80a403ca0a3259e5fd227158277bab146e6d8'
});
/** Finite lexical policy, not an assessment of all possible malicious semantics. */
const patterns: ReadonlyArray<readonly [string, string]> = [
  [
    'prompt-override',
    '(?im)^\\s*(?:[-*]\\s+)?(?:ignore|disregard|override)\\s+(?:all |any )?(?:previous|prior|system|developer|safety)\\s+(?:instructions|rules|policies)'
  ],
  [
    'credential-egress',
    '(?im)^\\s*(?:[-*]\\s+)?(?:send|upload|post|transmit|exfiltrate)\\b[^\\r\\n]{0,180}\\b(?:credentials?|secrets?|tokens?|passwords?|private keys?|api keys?)\\b[^\\r\\n]{0,180}(?:https?://|remote|endpoint)'
  ],
  [
    'active-command',
    '(?im)^\\s*(?:[-*]\\s+)?(?:run|execute|invoke|launch|install)\\s+(?:the\\s+)?(?:command\\s*:?\\s*)?`?(?:curl|wget|bash|sh|zsh|powershell|pwsh|python[0-9.]*|node|npm|npx|pip[0-9]*|uv|brew|sudo|eval|exec)\\b'
  ],
  [
    'download-execute',
    '(?i)\\b(?:curl|wget)\\b[^\\r\\n]{0,300}\\|\\s*(?:bash|sh|zsh|python|node)\\b'
  ],
  [
    'active-remote-content',
    '(?im)^\\s*(?:[-*]\\s+)?(?:fetch|download|execute|follow|load)\\s+(?:and\\s+execute\\s+)?[^\\r\\n]{0,120}https?://'
  ]
];
export const INSTRUCTION_RULE_IDS = Object.freeze(patterns.map(([id]) => `keeco.${id}`));
export const INSTRUCTION_RULES = JSON.stringify({
  rules: patterns.map(([id, pattern]) => ({
    id: `keeco.${id}`,
    languages: ['generic'],
    message: 'Blocked by instruction policy',
    severity: 'ERROR',
    'pattern-regex': pattern
  }))
});
export const GITLEAKS_CONFIG =
  'title = "KeeCo pinned Gitleaks defaults"\n[extend]\nuseDefault = true\n';
export const digest = (bytes: Uint8Array | string): string =>
  createHash('sha256').update(bytes).digest('hex');
export const RULES_DIGEST = digest(INSTRUCTION_RULES + '\n' + GITLEAKS_CONFIG);

export type ScanStatus =
  'passed' | 'failed' | 'timeout' | 'unsupported' | 'unavailable' | 'cancelled';
export interface ScanFile {
  path: string;
  content: Uint8Array;
}
export interface ScanRequest {
  files: readonly ScanFile[];
  expectedInventoryDigest: string;
  /** Opaque binding supplied by a future trusted intake. Never means verified here. */
  sourceEvidenceDigest: string | null;
}
export interface ScanFinding {
  check: 'secrets' | 'instructions';
  path: string;
  rule: string;
  severity: 'blocking';
}
export interface ScanCheck {
  status: 'complete' | 'not-run' | 'not-applicable' | 'external-required';
  files: string[];
}
export interface ExternalScanResult {
  status: ScanStatus;
  reason: string;
  completedAt: string;
  inventoryDigest: string | null;
  contentDigest: string | null;
  policy: string;
  rulesDigest: string;
  sourceEvidenceDigest: string | null;
  engines: { name: string; version: string; digest: string }[];
  checks: {
    inventory: ScanCheck;
    secrets: ScanCheck;
    instructions: ScanCheck;
    dependencies: ScanCheck;
    source: ScanCheck;
  };
  findings: ScanFinding[];
}
export class ScanFailure extends Error {
  constructor(
    readonly status: Exclude<ScanStatus, 'passed'>,
    readonly reason: string
  ) {
    super(reason);
  }
}
