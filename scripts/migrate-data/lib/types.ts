// Ledger shapes shared by the scanner, the generator and the validator.
//
// Every committed ledger JSON is a pure function of (source tree, manual
// overrides). The validator re-runs the scan and fails on any byte drift, so
// hand edits to the JSON are detected instead of silently accepted.

export const SCANNER_VERSION = 1;

export type Disposition = 'migrate' | 'replace' | 'archive' | 'retire-proposed' | 'unresolved';

export type LedgerStatus =
  | 'discovered'
  | 'mapped'
  | 'implemented'
  | 'fixture-verified'
  | 'isolated-rehearsed'
  | 'production-verified'
  | 'retired';

/** Statuses that require recorded target evidence (existing repo/test paths). */
export const EVIDENCE_REQUIRED_STATUSES: readonly LedgerStatus[] = [
  'implemented',
  'fixture-verified',
  'isolated-rehearsed',
  'production-verified',
  'retired'
];

export type LedgerScope =
  'tool-coverage' | 'table-coverage' | 'writer-coverage' | 'file-source-coverage';

/** Where a Go main.go candidate sits in the old repo taxonomy. */
export type ToolCategory =
  | 'backend-command'
  | 'builtin-plugin'
  | 'plugin-tool-cli'
  | 'sdk-example'
  | 'fixture'
  | 'local-scratch'
  | 'release-snapshot'
  | 'other-main';

export type RuntimeForm =
  'long-running-service' | 'one-shot-cli' | 'check-cli' | 'plugin-process' | 'example';

/** How a writer candidate is driven at runtime (scan-layer best effort). */
export type WriterForm =
  | 'bootstrap-background-task'
  | 'module-ticker-loop'
  | 'async-capture-flush'
  | 'request-scoped-async'
  | 'platform-store-write'
  | 'wake-signal'
  | 'dormant-constructed'
  | 'observer';

export type FileSourceForm = 'filesystem-store' | 'compose-volume' | 'config-root-default';

export interface SourceRef {
  /** Path relative to the explicit source root. Never absolute. */
  readonly path: string;
  /** Symbol / registration site inside the file, when applicable. */
  readonly symbol?: string;
  /** 1-based line of the anchor, when applicable. */
  readonly line?: number;
  /** sha256 hex of the referenced source file at scan time. */
  readonly digest: string;
}

export interface ScanFacts {
  /** Machine-derived classification; may be 'unknown'. */
  readonly category: string;
  /** Best-effort domain from naming conventions; 'unknown' when unmatched. */
  readonly domain: string;
  readonly needsReview: boolean;
  readonly notes: readonly string[];
}

export interface LedgerLayer {
  readonly disposition: Disposition;
  readonly status: LedgerStatus;
  /** Target owner in KeeCo (package path, doc anchor, or plan task). */
  readonly target?: string;
  readonly rationale: string;
  readonly openQuestions: readonly string[];
  /** Evidence anchors like 'repo:<path>' or 'test:<path>'; checked to exist. */
  readonly evidence?: readonly string[];
  /** Where this layer came from: scanner default or a reviewed override. */
  readonly provenance: 'scan-default' | 'manual';
  /** Override rule that produced this layer, for auditability. */
  readonly overrideRule?: string;
  /** Human note that this entry was reviewed even though nothing changed. */
  readonly reviewedAt?: string;
}

export interface BaseEntry {
  readonly id: string;
  readonly kind: string;
  readonly source: SourceRef;
  readonly scan: ScanFacts;
  readonly ledger: LedgerLayer;
}

export interface TableEvent {
  /**
   * Repository-relative path of the migration file that produced this event —
   * the full path, never a bare basename: same-named files in different
   * migration sets must not share identity.
   */
  readonly migration: string;
  readonly op: 'create' | 'drop' | 'rename-from' | 'rename-to';
  /** Static text of the statement head, kept for auditability. */
  readonly head: string;
  readonly needsReview: boolean;
  readonly reason?: string | undefined;
}

/** Which migration sequence a table's lifecycle belongs to. */
export type MigrationSetLabel =
  | 'production'
  | 'release-snapshot'
  | 'local-scratch'
  | 'hidden-copy'
  | 'fixture'
  | 'plugin-database'
  | 'unknown';

export interface TableEntry extends BaseEntry {
  readonly kind: 'table';
  readonly table: {
    readonly name: string;
    /** Prior names folded into this one by renames. */
    readonly aliases: readonly string[];
    readonly events: readonly TableEvent[];
    readonly finalState: 'live' | 'dropped' | 'temp' | 'unresolved';
    readonly domain: string;
    /**
     * Repository-relative directory of the migration set this lifecycle was
     * folded within ('backend/migrations' is the production sequence; every
     * other set is modeled separately and never merged into it).
     */
    readonly migrationSet: string;
    /** Classification of that set; 'unknown'/'hidden-copy' force needsReview. */
    readonly migrationSetLabel: MigrationSetLabel;
  };
}

export interface ToolEntry extends BaseEntry {
  readonly kind: 'tool';
  readonly tool: {
    readonly category: ToolCategory;
    readonly runtimeForm: RuntimeForm;
    /** go.mod module path that owns this main, when found. */
    readonly modulePath?: string | undefined;
    /** True when the same directory name appears under different modules. */
    readonly basenameCollision: boolean;
  };
}

export interface ModuleEntry extends BaseEntry {
  readonly kind: 'module';
  readonly module: {
    readonly modulePath: string;
    /** Number of main-package candidates under this module. */
    readonly mainCount: number;
  };
}

export interface WriterEntry extends BaseEntry {
  readonly kind: 'writer';
  readonly writer: {
    readonly form: WriterForm;
    /** Registration is guarded by a runtime condition in source. */
    readonly conditional: boolean;
    /** Authoritative tables touched, as statically visible. */
    readonly tables: readonly string[];
    readonly process: string;
  };
}

export interface FileSourceEntry extends BaseEntry {
  readonly kind: 'file-source';
  readonly fileSource: {
    readonly form: FileSourceForm;
    /** Config key or default path that roots the store, when visible. */
    readonly rootHint?: string | undefined;
    /** true when bytes are user data that must survive cutover. */
    readonly userBytes: boolean;
  };
}

export type LedgerEntry = TableEntry | ToolEntry | ModuleEntry | WriterEntry | FileSourceEntry;

export interface SourceSummary {
  /** Basename of the source root, for provenance without machine paths. */
  readonly rootName: string;
  readonly scannedAtNote: string;
  readonly counts: Readonly<Record<string, number>>;
  /** sha256 over the sorted per-entry digests; drifts on any source change. */
  readonly ledgerDigest: string;
}

export interface LedgerFile {
  readonly schemaVersion: number;
  readonly scannerVersion: number;
  readonly scope: LedgerScope;
  readonly sourceSummary: SourceSummary;
  /** Declared limits of the heuristic scan behind this ledger. */
  readonly methodNotes?: readonly string[];
  readonly entries: readonly LedgerEntry[];
}

export interface Violation {
  readonly code: string;
  readonly message: string;
  readonly entryId?: string;
}
