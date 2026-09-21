// Human-confirmed ledger layer. Everything here is a reviewed decision, not
// a scan fact; scan facts live in the generated JSON and always come from the
// source tree. Overrides are matched by exact entry ID, by table-name rule,
// or by ID prefix rule, in that priority order.
//
// Constraints enforced by the validator:
// - this batch (M01a) may propose retirement ('retire-proposed') but never
//   approve it ('retired');
// - an existing same-name package in KeeCo is never sufficient evidence
//   that an asset migrated — status stays at 'discovered'/'mapped' until the
//   owning task records real evidence.

import type { Disposition, LedgerLayer, LedgerStatus } from './lib/types';

export interface OverrideRule {
  /** Exact entry id, key value (table name / writer form), or prefix. */
  readonly match: string;
  readonly matchType: 'id' | 'key' | 'prefix';
  readonly layer: Partial<LedgerLayer>;
  readonly rationale: string;
}

const M01A_CONSTRAINT =
  'M01a records dispositions only; migration/rehearsal evidence belongs to the owning slice';

function layer(
  disposition: Disposition,
  status: LedgerStatus,
  rationale: string,
  extra?: Partial<LedgerLayer>
): Partial<LedgerLayer> {
  return { disposition, status, rationale, ...extra };
}

/**
 * Reviewed decisions for the 2026-09-19 ledger build. Sources: the M01a brief,
 * the 2026-09-17 asset inventory, and the read-only source verification
 * recorded in docs/verification/M01a.md.
 */
export const M01A_OVERRIDES: readonly OverrideRule[] = [
  // ---- tools: backend/cmd production binaries -------------------------------
  {
    match: 'tool:backend/cmd/tlaic-api',
    matchType: 'id',
    layer: layer(
      'replace',
      'mapped',
      'monolith API is decomposed into the Node Gateway and later workers; no whole-process proxy',
      {
        target: 'plan:P22 (per-domain slices)',
        openQuestions: ['per-route coverage lives in the C01 api-inventory, not here']
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'tool:backend/cmd/tlaic-gateway',
    matchType: 'id',
    layer: layer(
      'replace',
      'mapped',
      'model gateway moves into the Node model gateway (E01 scope)',
      {
        target: 'plan:E01/P03'
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'tool:backend/cmd/tlaic-plugin-host',
    matchType: 'id',
    layer: layer(
      'replace',
      'mapped',
      'untrusted plugin execution is redesigned as the Node isolated host',
      {
        target: 'plan:P07/P10'
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'tool:backend/cmd/tlaic-build-plane',
    matchType: 'id',
    layer: layer(
      'replace',
      'discovered',
      'no KeeCo-owned Go process is retained: build-plane capabilities, if still needed, are re-implemented as a Node/TS slice; external infrastructure (Docker daemon, BuildKit, registry) may remain external dependencies — that is distinct from keeping a first-party Go service',
      {
        target: 'plan:P07/P12 (Node isolation & plugin platform)',
        openQuestions: [
          'which build capabilities are actually required after cutover',
          'which Node slice owns the replacement before any retirement of this tool'
        ]
      }
    ),
    rationale:
      'second-round review: the ledger must not imply keeping a first-party Go runtime service'
  },
  {
    match: 'tool:backend/cmd/tlaic-agent-dataize',
    matchType: 'id',
    layer: layer(
      'retire-proposed',
      'discovered',
      'one-shot plan/apply CLI for TL-Claw/ArtifactTrace dataization — not a resident worker; rerun only if that migration is actually performed',
      {
        openQuestions: ['whether the tl_claw dataization ever ran in production']
      }
    ),
    rationale: 'corrects the earlier asset-inventory classification as a worker'
  },
  {
    match: 'tool:backend/cmd/tlaic-package-conformance',
    matchType: 'id',
    layer: layer(
      'retire-proposed',
      'discovered',
      'one-shot conformance check CLI for sandbox packages, not a resident worker',
      {
        openQuestions: ['whether a Node equivalent is needed for the retained plugin platform']
      }
    ),
    rationale: 'corrects the earlier asset-inventory classification as a worker'
  },
  {
    match: 'tool:backend/cmd/tlaic-secrets-rotate',
    matchType: 'id',
    layer: layer(
      'replace',
      'mapped',
      'key rotation must exist before ciphertext migration; Node rewrite candidate (M01b)',
      {
        target: 'plan:P22/M01b'
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'tool:backend/cmd/',
    matchType: 'prefix',
    layer: layer(
      'unresolved',
      'discovered',
      'maintenance/one-shot CLI; classify rewrite vs drop during P22 third batch',
      {
        openQuestions: ['seeds/validate/pack/rotate priority list per P22 plan']
      }
    ),
    rationale: M01A_CONSTRAINT
  },

  // ---- tools: plugins, SDK examples, fixtures, scratch ----------------------
  {
    match: 'tool:plugins/builtin/',
    matchType: 'prefix',
    layer: layer(
      'replace',
      'discovered',
      'builtin Go plugins are re-implemented as Node capabilities per domain (orchestration modes, channels, office, workspace)',
      {
        target: 'plan:P05/P10/P12/P14/P15',
        openQuestions: ['per-plugin capability mapping is owned by the domain tasks']
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'tool:plugins/tools/',
    matchType: 'prefix',
    layer: layer(
      'retire-proposed',
      'discovered',
      'plugin packaging CLIs (pack/validate/conformance) — Node rewrite only if the plugin platform retains Go-style bundles'
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'tool:plugins/sdk/',
    matchType: 'prefix',
    layer: layer(
      'retire-proposed',
      'discovered',
      'Go SDK examples document the legacy plugin contract; no user data, no rewrite'
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'category:fixture',
    matchType: 'key',
    layer: layer(
      'archive',
      'discovered',
      'test fixture mains; archived with history, never shipped'
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'tool:.local/',
    matchType: 'prefix',
    layer: layer(
      'archive',
      'discovered',
      'local scratch probes under hidden directories; not source assets, kept so counts stay honest'
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'tool:.codex-docs-release/',
    matchType: 'prefix',
    layer: layer(
      'archive',
      'discovered',
      'frozen release-snapshot copy of backend/cmd; excluded from production counts, kept for provenance'
    ),
    rationale: M01A_CONSTRAINT
  },

  // ---- modules --------------------------------------------------------------
  {
    match: 'module:backend',
    matchType: 'id',
    layer: layer(
      'replace',
      'mapped',
      'single production Go module; retired domain-by-domain as slices land',
      {
        target: 'plan:P23'
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'module:plugins',
    matchType: 'prefix',
    layer: layer(
      'retire-proposed',
      'discovered',
      'plugin/SDK modules retire with the Go plugin runtime'
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'module:.local/',
    matchType: 'prefix',
    layer: layer('archive', 'discovered', 'scratch modules'),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'module:.codex-docs-release/',
    matchType: 'prefix',
    layer: layer('archive', 'discovered', 'snapshot modules'),
    rationale: M01A_CONSTRAINT
  },

  // ---- writers --------------------------------------------------------------
  {
    match: 'writer:backend/internal/bootstrap/apiprocess/bundle.go#L',
    matchType: 'prefix',
    layer: layer(
      'replace',
      'discovered',
      'background writer registrations must each stop, drain and hand over before single-writer cutover; see cutover-runbook',
      {
        target: 'plan:P23',
        openQuestions: ['per-task drain condition and authoritative tables']
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'writer:backend/internal/modules/orchestration/module.go#',
    matchType: 'prefix',
    layer: layer(
      'replace',
      'discovered',
      'attachment parsing recovery loop (15s) — attachment bytes move to the artifact store, recovery to the Node runtime',
      {
        target: 'plan:P05/P13'
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'writer:backend/internal/modules/gateway/service/llm_payload_capture.go#',
    matchType: 'prefix',
    layer: layer(
      'replace',
      'discovered',
      'async LLM payload capture persists request bodies for tracing; retention window undecided',
      {
        target: 'plan:P04/P18',
        openQuestions: ['payload retention window and whether history migrates']
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'writer:backend/internal/platform/harnessintegration/control_store.go#',
    matchType: 'prefix',
    layer: layer(
      'replace',
      'discovered',
      'runtime mode control state and lease writes move into the Node execution authority',
      {
        target: 'plan:P02'
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'form:wake-signal',
    matchType: 'key',
    layer: layer(
      'replace',
      'discovered',
      'pg_notify wake channels are notification transport, not durable writers; Node equivalents use the outbox',
      {
        target: 'plan:P02'
      }
    ),
    rationale: 'kept separate from business writers per the M01a brief'
  },

  // ---- file sources ---------------------------------------------------------
  {
    match: 'file-source:',
    matchType: 'prefix',
    layer: layer(
      'migrate',
      'mapped',
      'file storage surfaces move to the artifact store with metadata/bytes split; byte migration rehearsed on copies only',
      {
        target: 'plan:P13',
        openQuestions: ['per-root byte counts unknown until an isolated copy is inspected']
      }
    ),
    rationale: M01A_CONSTRAINT
  },

  // ---- tables: high-stakes explicit dispositions ----------------------------
  {
    match: 'users',
    matchType: 'key',
    layer: layer(
      'migrate',
      'mapped',
      'user rows are must-keep identity data; current identity migration covers only a subset of columns/tables and lacks tenant/email policy',
      {
        target: 'packages/identity + apps/cli db migrate-identity',
        openQuestions: [
          'tenant binding and email uniqueness policy across tenants not frozen',
          'coverage of external identities / service accounts undecided (most are trimmed by design)'
        ]
      }
    ),
    rationale: 'recorded gap: identity migration is partial by design in this phase'
  },
  {
    match: 'model_providers',
    matchType: 'key',
    layer: layer(
      'migrate',
      'mapped',
      'provider rows incl. AES-256-GCM credential ciphertext; decryption requires the old master key handover',
      {
        target: 'scripts/import-legacy-models.mjs (interim) → plan:E01 model gateway',
        openQuestions: [
          'import lacks snapshot consistency, batch checkpoints and schema identifier checks (M01b scope)',
          'default import script reads local.yaml and applies directly — must not run against shared old data'
        ]
      }
    ),
    rationale: 'first isolated rehearsal slice planned for M01b after E01 frees the write window'
  },
  {
    match: 'model_catalog',
    matchType: 'key',
    layer: layer('migrate', 'mapped', 'catalog rows migrate with the provider set', {
      target: 'plan:E01/M01b'
    }),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'model_price',
    matchType: 'key',
    layer: layer(
      'migrate',
      'mapped',
      'renamed to model_price_tiers in migration 0103; decimal precision must round-trip exactly',
      {
        target: 'plan:P03/M01b'
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'sandbox_',
    matchType: 'key',
    layer: layer(
      'retire-proposed',
      'discovered',
      'sandbox bookkeeping tables mostly retire with the Go sandbox plane; keep only operational evidence needed for audit',
      {
        openQuestions: ['which sandbox tables hold user-visible history vs internal state']
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'tl_claw_',
    matchType: 'key',
    layer: layer(
      'retire-proposed',
      'discovered',
      'TL-Claw era tables; candidate for archive-only retirement',
      {
        openQuestions: ['whether agentdataize ever populated them in production']
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'agent_instances',
    matchType: 'key',
    layer: layer('archive', 'discovered', 'legacy OpenClaw instances are read-only history', {
      openQuestions: ['any user-visible data referencing instances']
    }),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'collaboration',
    matchType: 'key',
    layer: layer(
      'migrate',
      'mapped',
      'collaboration history keeps semantics per collaboration-baseline; event ordering must round-trip',
      {
        target: 'plan:P05/P06'
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'runtime_',
    matchType: 'key',
    layer: layer(
      'migrate',
      'mapped',
      'runtime_* tables split into must-keep history (events, transcripts) vs reproducible state; per-table classification during P05/P02 slices',
      {
        target: 'plan:P02/P05',
        openQuestions: ['which runtime tables are reproducible from events']
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'matter_',
    matchType: 'key',
    layer: layer(
      'migrate',
      'mapped',
      'matter domain tables keep structure; OpenViking boundary undecided',
      {
        target: 'plan:P16'
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'knowledge_',
    matchType: 'key',
    layer: layer(
      'migrate',
      'mapped',
      'knowledge metadata migrates; bytea chunks move to the artifact store with digest reconciliation',
      {
        target: 'plan:P13/P16'
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'document',
    matchType: 'key',
    layer: layer(
      'migrate',
      'mapped',
      'document revisions/proposals/receipts (bytea ≤20MB) must preserve proposal/receipt semantics',
      {
        target: 'plan:P14'
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'audit_',
    matchType: 'key',
    layer: layer(
      'migrate',
      'mapped',
      'audit history is authoritative and must not be replaced by diagnostics events',
      {
        target: 'plan:P18'
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'gateway_request_traces',
    matchType: 'key',
    layer: layer(
      'unresolved',
      'discovered',
      'large trace tables: full-history migration vs windowed archive undecided',
      {
        openQuestions: ['retention window and volume']
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'gateway_trace_llm_payloads',
    matchType: 'key',
    layer: layer(
      'unresolved',
      'discovered',
      'payload bodies may contain user content; retention/migration policy undecided',
      {
        openQuestions: ['privacy review before any copy']
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'tenants',
    matchType: 'key',
    layer: layer(
      'migrate',
      'mapped',
      'single-tenant local scope keeps the tenant row as the root identity anchor',
      {
        target: 'packages/identity'
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'monthly_quotas',
    matchType: 'key',
    layer: layer('migrate', 'mapped', 'quota ledger migrates with decimal amounts intact', {
      target: 'plan:P09'
    }),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'plugin_',
    matchType: 'key',
    layer: layer(
      'migrate',
      'mapped',
      'plugin platform history (projects/revisions/market/enterprise/runtime) migrates via the import pipeline',
      {
        target: 'plan:P10'
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'skill_',
    matchType: 'key',
    layer: layer(
      'migrate',
      'mapped',
      'skill projects/drafts/revisions/assets migrate with byte assets to the artifact store',
      {
        target: 'plan:P11'
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'automation_',
    matchType: 'key',
    layer: layer(
      'migrate',
      'mapped',
      'automation tasks/runs keep the (task, occurrence) idempotency contract',
      {
        target: 'plan:P17'
      }
    ),
    rationale: M01A_CONSTRAINT
  },
  {
    match: 'teams',
    matchType: 'key',
    layer: layer(
      'migrate',
      'mapped',
      'org structure migrates as final state, sync history does not',
      {
        target: 'plan:P01'
      }
    ),
    rationale: M01A_CONSTRAINT
  }
];

const BY_ID = new Map<string, OverrideRule>();
for (const rule of M01A_OVERRIDES) {
  if (rule.matchType === 'id') BY_ID.set(rule.match, rule);
}

export interface OverrideSet {
  /** Rules to apply (M01A_OVERRIDES for the committed build; tests vary it). */
  readonly rules: readonly OverrideRule[];
  /** Guards: statuses/dispositions this build is allowed to emit. */
  readonly allowRetired?: boolean;
}

/**
 * Key rules match the table name (table entries) or `form:<writer-form>`
 * (writer entries). A key rule matches when equal, or when it is a stem:
 * 'sandbox_' matches 'sandbox_runs'; 'users' matches 'users' but not
 * 'users_audit' unless the boundary is '_'.
 */
function keyMatches(match: string, key: string): boolean {
  if (key === match) return true;
  if (match.endsWith('_')) return key.startsWith(match);
  return key.startsWith(`${match}_`);
}

function ruleFor(
  id: string,
  extraKey: string | null,
  rules: readonly OverrideRule[]
): OverrideRule | null {
  const byId = BY_ID.get(id);
  if (byId !== undefined && rules.includes(byId)) return byId;
  for (const rule of rules) {
    if (rule.matchType === 'id' && rule.match === id) return rule;
  }
  if (extraKey !== null) {
    let best: OverrideRule | null = null;
    for (const rule of rules) {
      if (rule.matchType !== 'key') continue;
      if (
        keyMatches(rule.match, extraKey) &&
        (best === null || rule.match.length > best.match.length)
      ) {
        best = rule;
      }
    }
    if (best !== null) return best;
  }
  // Longest prefix wins so 'tool:backend/cmd/' loses to exact ids above.
  let best: OverrideRule | null = null;
  for (const rule of rules) {
    if (rule.matchType !== 'prefix') continue;
    if (id.startsWith(rule.match) && (best === null || rule.match.length > best.match.length))
      best = rule;
  }
  return best;
}

/**
 * Applies the reviewed layer onto the default (unresolved/discovered) ledger
 * layer. Matched rules mark the layer provenance='manual' and record the rule
 * so machine discovery and human decisions stay separable in the committed
 * JSON. 'retired' is refused unless the caller explicitly allows it — M01a
 * may only propose retirement.
 */
export function applyOverrides(
  id: string,
  base: LedgerLayer,
  set: OverrideSet,
  extraKey?: string
): LedgerLayer {
  const rule = ruleFor(id, extraKey ?? null, set.rules);
  if (rule === null) return base;
  const merged: LedgerLayer = {
    ...base,
    ...rule.layer,
    rationale: rule.layer.rationale ?? rule.rationale,
    openQuestions: rule.layer.openQuestions ?? base.openQuestions,
    provenance: 'manual',
    overrideRule: `${rule.matchType}:${rule.match}`
  };
  if (merged.status === 'retired' && set.allowRetired !== true) {
    return {
      ...merged,
      status: 'discovered',
      rationale: `${merged.rationale} [retirement blocked: no approver in this batch]`
    };
  }
  return merged;
}

export { layer as overrideLayer };
