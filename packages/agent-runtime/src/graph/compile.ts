import type { NodeSpec } from '@keeco/contracts/graph-definition';
import { requireDefaultAgentRuntimeHash } from '../platform-facilities.js';
import { stableJSON } from './snapshot.js';
import {
  GRAPH_PLAN_VERSION,
  GraphPlanError,
  type GraphDefinition,
  type GraphPlan
} from './plan-types.js';
import { compileGraphPlan, verifyGraphPlan } from './plan.js';

/**
 * US07 pure DSL→IR compilation front (W01/W02). `compileGraphPlan` stays the
 * single semantic compiler; this module is the admission-facing result type:
 * located diagnostics instead of a thrown first error, plus the fixed
 * definition/schema/capability/IR digests callers seal into bindings.
 *
 * A compile failure is a DIAGNOSTIC category, never an execution failure —
 * no plan exists, so zero nodes dispatch, and the refusal is a typed result
 * rather than a failed run row. Determinism (W02) is inherited from the
 * compiler itself: every digest is taken over `stableJSON`, so the same
 * source always yields the same IR digest, and `verifyGraphPlanMatches`
 * re-derives a plan after a trust boundary so in-flight IR cannot silently
 * change. Simple Q&A never touches this module — the graph lane is opt-in.
 */

export interface GraphCompileDiagnostic {
  /** GraphPlanFailure code, or `graph_compile_structure` for pre-pass finds. */
  readonly code: string;
  /** JSON-pointer location inside the DSL source. */
  readonly path: string;
  readonly message: string;
}

export interface GraphCompileDigests {
  readonly definitionDigest: string;
  readonly schemaDigest: string;
  readonly capabilityDigest: string;
  readonly irDigest: string;
}

export type GraphCompileResult =
  | { ok: true; plan: GraphPlan; digests: GraphCompileDigests }
  | { ok: false; diagnostics: readonly GraphCompileDiagnostic[] };

const digest = (text: string) => `sha256:${requireDefaultAgentRuntimeHash().sha256Hex(text)}`;

/** Mirrors the control-only set the semantic compiler enforces (plan.ts). */
const CONTROL_ONLY_KINDS: readonly NodeSpec['kind'][] = [
  'End',
  'Condition',
  'Router',
  'Parallel',
  'HumanApproval',
  'Wait',
  'Schedule',
  'EventReceive',
  'Checkpoint',
  'Compensate',
  'ToolLoop',
  'Break',
  'Continue'
];

/**
 * Independent structural checks that COLLECT diagnostics instead of throwing
 * at the first one. Each check reads only the raw DSL, so one broken region
 * cannot mask another. The authoritative semantic pass still runs afterwards;
 * these exist so admission can report several located problems at once.
 */
export function graphStructureDiagnostics(
  source: GraphDefinition
): readonly GraphCompileDiagnostic[] {
  const diagnostics: GraphCompileDiagnostic[] = [];
  const push = (code: string, path: string, message: string) =>
    diagnostics.push({ code, path, message });
  const graph = source.graph;

  const nodeIds = new Set<string>();
  for (const node of graph.nodes) {
    if (nodeIds.has(node.id)) {
      push('graph_compile_structure', `/graph/nodes/${node.id}`, 'duplicate node id');
    }
    nodeIds.add(node.id);
  }
  if (!nodeIds.has(graph.entryNodeId)) {
    push(
      'graph_compile_structure',
      '/graph/entryNodeId',
      `entry node '${graph.entryNodeId}' is not declared`
    );
  }

  graph.controlEdges.forEach((edge, index) => {
    for (const endpoint of [edge.from, edge.to]) {
      if (!nodeIds.has(endpoint.nodeId)) {
        push(
          'graph_compile_structure',
          `/graph/controlEdges/${index}`,
          `edge references undeclared node '${endpoint.nodeId}'`
        );
      }
    }
  });

  const schemaNames = new Set<string>();
  for (const { name } of graph.schemas) {
    if (schemaNames.has(name)) {
      push('graph_compile_structure', `/graph/schemas/${name}`, 'duplicate schema');
    }
    schemaNames.add(name);
  }
  for (const ref of [source.interface.inputSchemaRef, source.interface.outputSchemaRef]) {
    if (!schemaNames.has(ref.replace(/^#\/schemas\//, ''))) {
      push(
        'graph_compile_structure',
        `/interface/${ref === source.interface.inputSchemaRef ? 'inputSchemaRef' : 'outputSchemaRef'}`,
        `interface schema '${ref}' is not declared`
      );
    }
  }

  const declared = new Set(source.dependencyRequirements.map((item) => item.id));
  const dependencyIds = new Set<string>();
  for (const item of source.dependencyRequirements) {
    if (dependencyIds.has(item.id)) {
      push(
        'graph_compile_structure',
        `/dependencyRequirements/${item.id}`,
        'duplicate declaration'
      );
    }
    dependencyIds.add(item.id);
    if (!/^sha256:[a-f0-9]{64}$/.test(item.revisionDigest)) {
      push(
        'graph_compile_structure',
        `/dependencyRequirements/${item.id}`,
        'dependency revision is not pinned to a sha256 digest'
      );
    }
  }
  const bindingIds = new Set<string>();
  for (const binding of source.pluginBindings) {
    if (bindingIds.has(binding.id)) {
      push('graph_compile_structure', `/pluginBindings/${binding.id}`, 'duplicate declaration');
    }
    bindingIds.add(binding.id);
    if (!declared.has(binding.pluginDependencyId)) {
      push(
        'graph_compile_structure',
        `/pluginBindings/${binding.id}`,
        `plugin dependency '${binding.pluginDependencyId}' is not declared`
      );
    }
  }
  const slotIds = new Set<string>();
  for (const slot of source.stateContract.slots) {
    if (slotIds.has(slot.id)) {
      push('graph_compile_structure', `/stateContract/slots/${slot.id}`, 'duplicate declaration');
    }
    slotIds.add(slot.id);
  }

  for (const node of graph.nodes) {
    if (CONTROL_ONLY_KINDS.includes(node.kind) && node.outputs.length > 0) {
      push(
        'graph_compile_structure',
        `/graph/nodes/${node.id}`,
        `control-only node kind '${node.kind}' must not declare data outputs`
      );
    }
  }
  return diagnostics;
}

/** Fixed digests over the frozen plan: what a binding seals (W02). */
export function graphPlanDigests(plan: GraphPlan): GraphCompileDigests {
  const definition = plan.definition;
  const schemas = [...definition.graph.schemas]
    .map(({ name, schema }) => [name, schema] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const capability = {
    requiredNodeKinds: plan.requiredNodeKinds,
    dependencies: [...definition.dependencyRequirements].sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    ),
    pluginBindings: [...definition.pluginBindings]
      .map(({ id, pluginDependencyId, operations, packageSource }) => ({
        id,
        pluginDependencyId,
        ...(packageSource ? { packageSource } : {}),
        operations: [...operations].sort()
      }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    ...('workflowId' in definition && definition.workflowId
      ? { workflowId: definition.workflowId }
      : {}),
    ...('connectorBindings' in definition && definition.connectorBindings?.length
      ? { connectorBindings: definition.connectorBindings }
      : {}),
    stateSlots: [...definition.stateContract.slots]
      .map(({ id, schemaRef, persistence }) => ({ id, schemaRef, persistence }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    executionRequirements: definition.executionRequirements
  };
  return {
    definitionDigest: plan.definitionDigest,
    schemaDigest: digest(`${GRAPH_PLAN_VERSION}\nschemas\n${stableJSON(schemas)}`),
    capabilityDigest: digest(`${GRAPH_PLAN_VERSION}\ncapability\n${stableJSON(capability)}`),
    irDigest: plan.digest
  };
}

/**
 * Compile a DSL source for admission. Structural problems are collected
 * together; a structurally clean source then goes through the full semantic
 * compiler, whose first failure becomes one located diagnostic. Unexpected
 * errors still propagate — they are product defects, not DSL problems.
 */
export function compileGraphSource(source: GraphDefinition): GraphCompileResult {
  const structural = graphStructureDiagnostics(source);
  if (structural.length > 0) return { ok: false, diagnostics: structural };
  try {
    const plan = compileGraphPlan(source);
    return { ok: true, plan, digests: graphPlanDigests(plan) };
  } catch (error) {
    if (error instanceof GraphPlanError) {
      return {
        ok: false,
        diagnostics: [{ code: error.code, path: error.path, message: error.message }]
      };
    }
    throw error;
  }
}

/**
 * Trust-boundary re-verification without throwing: recompiles the serialized
 * plan and proves the IR still matches its own digest. A mismatch is a
 * diagnostic (the plan is not what was sealed), never an execution attempt.
 */
export function verifyGraphPlanMatches(
  plan: GraphPlan
): { ok: true; plan: GraphPlan } | { ok: false; diagnostics: readonly GraphCompileDiagnostic[] } {
  try {
    return { ok: true, plan: verifyGraphPlan(plan) };
  } catch (error) {
    if (error instanceof GraphPlanError) {
      return {
        ok: false,
        diagnostics: [{ code: error.code, path: error.path, message: error.message }]
      };
    }
    throw error;
  }
}
