import { describe, expect, it } from 'vitest';
import {
  FIRST_PARTY_ORCHESTRATION_MODES,
  buildRuntimeModeCatalog,
  modeRevision,
  runtimeModeSelectionId
} from '@keeco/agent-platform';

/**
 * P12c batch 3: first-party orchestration mode registry + legacy catalog
 * projection (`GET /api/runtime/v1/runtime-modes` shape). Invariants mirror
 * the imported frontend reader (`src/client/shared/api/runtimeModes.ts`
 * parseRuntimeModeCatalog).
 */

const TEST_EXECUTORS = new Set(FIRST_PARTY_ORCHESTRATION_MODES.map((mode) => mode.key));

const ALL_CONTRACTS = new Set([
  'harness.model.v1',
  'harness.planner.v1',
  'harness.tool.v1',
  'harness.evaluation.v1',
  'harness.workflow.v1'
]);

describe('orchestration mode registry', () => {
  it('does not advertise a mode as executable from its dependency contracts alone', () => {
    const catalog = buildRuntimeModeCatalog('t1', 'u1', { satisfiedContracts: ALL_CONTRACTS });
    expect(catalog.defaultId).toBe('');
    expect(
      catalog.items.every(
        (item) => !item.available && item.reasonCode === 'mode_executor_unavailable'
      )
    ).toBe(true);
  });
  it('registers the 10 first-party product modes with v2 contract and admit/advance', () => {
    expect(FIRST_PARTY_ORCHESTRATION_MODES).toHaveLength(10);
    const keys = FIRST_PARTY_ORCHESTRATION_MODES.map((mode) => mode.key);
    expect(new Set(keys).size).toBe(10);
    expect(keys).toEqual(
      expect.arrayContaining([
        'adaptive',
        'focused',
        'planned',
        'parallel',
        'review',
        'rewoo',
        'tot',
        'verified',
        'reflexion',
        'workflow'
      ])
    );
    for (const mode of FIRST_PARTY_ORCHESTRATION_MODES) {
      expect(mode.contract).toBe('harness.orchestrator.v2');
      expect(mode.operations).toEqual(['admit', 'advance']);
      expect(mode.packageKey).toBe(`orchestrator.${mode.key}`);
      expect(mode.requiredContracts.length).toBeGreaterThan(0);
    }
    // supervisor-router-go (harness.orchestrator.v1 example) is not registered.
    expect(keys).not.toContain('supervisor-router-go');
    // Exactly three modes carry a legacy shortcut.
    expect(
      FIRST_PARTY_ORCHESTRATION_MODES.filter((mode) => mode.legacyKey !== undefined).map(
        (mode) => mode.legacyKey
      )
    ).toEqual(['adaptive', 'focused', 'parallel']);
    // adaptive is the legacy default.
    expect(FIRST_PARTY_ORCHESTRATION_MODES.filter((mode) => mode.isDefault)).toHaveLength(1);
  });

  it('projects a catalog that satisfies the legacy reader invariants', () => {
    const catalog = buildRuntimeModeCatalog('t1', 'u1', {
      satisfiedContracts: ALL_CONTRACTS,
      executableModes: TEST_EXECUTORS
    });
    expect(catalog.revision.startsWith('sha256:')).toBe(true);
    expect(catalog.items).toHaveLength(10);
    const ids = new Set<string>();
    for (const item of catalog.items) {
      for (const key of ['id', 'revision', 'name', 'summary', 'packageKey', 'providerVersion'])
        expect(typeof item[key as keyof typeof item]).toBe('string');
      expect(item.mechanism.name.length).toBeGreaterThan(0);
      expect(item.mechanism.idea.length).toBeGreaterThan(0);
      expect(typeof item.available).toBe('boolean');
      expect(typeof item.group).toBe('string');
      expect(typeof item.packageName).toBe('string');
      expect(typeof item.reason).toBe('string');
      expect(typeof item.reasonCode).toBe('string');
      if (!item.available) expect(item.reason.length).toBeGreaterThan(0);
      expect(ids.has(item.id)).toBe(false);
      ids.add(item.id);
    }
    // This registry fixture supplies all contracts and mode executors.
    expect(catalog.items.every((item) => item.available)).toBe(true);
    const adaptive = catalog.items.find((item) => item.packageKey === 'orchestrator.adaptive');
    expect(catalog.defaultId).toBe(adaptive?.id);
    // Legacy ordering: packageKey/entryKey lexicographic.
    const order = catalog.items.map((item) => item.packageKey);
    expect([...order].sort()).toEqual(order);
  });

  it('marks modes unavailable honestly when contracts are missing', () => {
    const catalog = buildRuntimeModeCatalog('t1', 'u1', {
      executableModes: TEST_EXECUTORS,
      satisfiedContracts: new Set(['harness.model.v1'])
    });
    const byKey = new Map(catalog.items.map((item) => [item.packageKey, item]));
    // planned/review/tot need only harness.model.v1.
    for (const key of ['orchestrator.planned', 'orchestrator.review', 'orchestrator.tot'])
      expect(byKey.get(key)?.available).toBe(true);
    // adaptive misses planner, parallel misses tool, workflow misses workflow.
    for (const key of [
      'orchestrator.adaptive',
      'orchestrator.parallel',
      'orchestrator.workflow',
      'orchestrator.verified'
    ]) {
      const item = byKey.get(key);
      expect(item?.available).toBe(false);
      expect(item?.reasonCode).toBe('mode_contract_unsatisfied');
      expect(item?.reason.length).toBeGreaterThan(0);
    }
    // Default (adaptive) unavailable → empty defaultId, which the legacy
    // reader treats as "no default".
    expect(catalog.defaultId).toBe('');
  });

  it('honors per-mode availability overrides (e.g. workflow binding)', () => {
    const catalog = buildRuntimeModeCatalog('t1', 'u1', {
      executableModes: TEST_EXECUTORS,
      satisfiedContracts: ALL_CONTRACTS,
      unavailableReasons: {
        workflow: { code: 'mode_binding_required', reason: '需要先绑定一个已准入的工作流' }
      }
    });
    const workflow = catalog.items.find((item) => item.packageKey === 'orchestrator.workflow');
    expect(workflow?.available).toBe(false);
    expect(workflow?.reasonCode).toBe('mode_binding_required');
    expect(catalog.items.filter((item) => item.available)).toHaveLength(9);
  });

  it('keeps selection identity stable per actor and distinct across tenants', () => {
    const adaptive = FIRST_PARTY_ORCHESTRATION_MODES.find((mode) => mode.key === 'adaptive');
    if (!adaptive) throw new Error('adaptive mode missing');
    const id1 = runtimeModeSelectionId('t1', 'u1', adaptive);
    expect(id1).toBe(runtimeModeSelectionId('t1', 'u1', adaptive));
    expect(id1).not.toBe(runtimeModeSelectionId('t2', 'u1', adaptive));
    expect(id1).not.toBe(runtimeModeSelectionId('t1', 'u2', adaptive));
    expect(id1).toMatch(/^mode-[0-9a-f]{32}$/);
    expect(modeRevision(adaptive)).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('passes legacyKey through only where the legacy catalog had one', () => {
    const catalog = buildRuntimeModeCatalog('t1', 'u1', {
      satisfiedContracts: ALL_CONTRACTS,
      executableModes: TEST_EXECUTORS
    });
    const withLegacy = catalog.items.filter((item) => item.legacyKey !== undefined);
    expect(withLegacy.map((item) => item.legacyKey).sort()).toEqual([
      'adaptive',
      'focused',
      'parallel'
    ]);
  });
});
