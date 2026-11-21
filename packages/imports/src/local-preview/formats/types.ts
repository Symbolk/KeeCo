export const importSources = ['dsh', 'skill', 'mcp', 'agent-plugins'] as const;
export type ImportSource = (typeof importSources)[number];

/**
 * Raw ecosystem bundle model (P11 batch 1): the unmodified bytes of one
 * external ecosystem artifact — DSH release document, SKILL.md bundle from an
 * open market, or an MCP server descriptor — plus its market coordinates.
 * Parsers are STATIC: they decode and classify bytes, never execute, fetch,
 * or evaluate anything referenced by the bundle.
 */
export const ecosystemMarkets = [
  'dsh',
  'skillhub',
  'clawhub',
  'skillssh',
  'skillsmp',
  'url',
  'mcp'
] as const;
export type EcosystemMarket = (typeof ecosystemMarkets)[number];

export interface RawImportFile {
  /** Relative, '/'-separated path inside the bundle. */
  path: string;
  content: Uint8Array;
  mediaType?: string;
}

export interface RawEcosystemBundle {
  market: EcosystemMarket;
  owner?: string;
  slug?: string;
  version?: string;
  sourceUrl?: string;
  /** SPDX id when the market supplies one separately from the files. */
  license?: string;
  tags?: string[];
  files: RawImportFile[];
}

export interface ImportFinding {
  code: string;
  severity: 'block' | 'warn' | 'info';
  message: string;
}

export interface ParsedAsset {
  path: string;
  kind: 'instruction' | 'reference' | 'code';
  mediaType: string;
  /** sha256:<64 hex> content digest; bytes are NOT retained (P13 owns bytes). */
  contentDigest: string;
  sizeBytes: number;
}

export interface ParsedCapability {
  /** Namespaced capability id, compatible with the import ledger pattern. */
  id: string;
  version: string;
  sideEffect: 'none' | 'idempotent' | 'external-unknown';
  origin: string;
}

export interface ParsedDependency {
  kind: string;
  sourceNamespace: string;
  packageKey: string;
  version?: string;
  optional?: boolean;
}

export interface ParsedEcosystemPackage {
  market: EcosystemMarket;
  /** Ledger-level source the package maps onto. */
  source: ImportSource;
  name: string;
  version: string;
  license: string | null;
  entry?: string;
  capabilities: ParsedCapability[];
  findings: ImportFinding[];
  assets: ParsedAsset[];
  dependencies: ParsedDependency[];
  skippedFiles: string[];
  /** sha256:<64 hex> fingerprint over market coordinates + file digests. */
  sourceDigest: string;
}

export type EcosystemParseResult =
  | { ok: true; pkg: ParsedEcosystemPackage }
  | { ok: false; error: string; findings: ImportFinding[] };
