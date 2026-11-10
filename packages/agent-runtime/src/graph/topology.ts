import type { ControlEdge, NodeSpec } from '@keeco/contracts/graph-definition';
import {
  graphControlInputs,
  graphControlOutputs,
  graphJoinBranches,
  isGraphLoop
} from './ports.js';
import {
  GraphPlanBudget,
  planFail,
  type GraphDefinition,
  type GraphJoinRegion,
  type GraphLoopRegion
} from './plan-types.js';

export interface GraphTopology {
  nodes: Map<string, NodeSpec>;
  incoming: Map<string, ControlEdge[]>;
  outgoing: Map<string, ControlEdge[]>;
  order: string[];
  loops: GraphLoopRegion[];
  joins: GraphJoinRegion[];
  available: Map<string, Set<string>>;
  edgeAvailable: Map<ControlEdge, Set<string>>;
  owners: Map<string, string[]>;
}

const controlError = (id: string, message: string): never =>
  planFail('graph_plan_control', `/graph/nodes/${id}`, message);
const intersection = (sets: readonly ReadonlySet<string>[]): Set<string> =>
  new Set([...(sets[0] ?? [])].filter((id) => sets.every((set) => set.has(id))));

export function compileGraphTopology(
  spec: GraphDefinition,
  budget: GraphPlanBudget
): GraphTopology {
  const { graph } = spec;
  if (!graph.nodes.length || graph.nodes.length > 1024 || graph.controlEdges.length > 4096)
    planFail(
      'graph_plan_budget',
      '/graph',
      'graph must contain 1–1024 nodes and at most 4096 edges'
    );
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  if (nodes.size !== graph.nodes.length) controlError('', 'duplicate node id');
  const starts = graph.nodes.filter((node) => node.kind === 'Start');
  if (starts.length !== 1 || starts[0]!.id !== graph.entryNodeId)
    controlError(graph.entryNodeId, 'entry must be the sole Start node');
  if (!graph.nodes.some((node) => node.kind === 'End')) controlError('', 'missing End node');
  const incoming = new Map(graph.nodes.map(({ id }) => [id, [] as ControlEdge[]]));
  const outgoing = new Map(graph.nodes.map(({ id }) => [id, [] as ControlEdge[]]));
  const continuation = (edge: ControlEdge) =>
    edge.to.port === 'continue' && isGraphLoop(nodes.get(edge.to.nodeId)!);
  for (const edge of graph.controlEdges) {
    budget.spend();
    const from = nodes.get(edge.from.nodeId),
      to = nodes.get(edge.to.nodeId);
    if (!from || !to) controlError('', 'edge references a missing node');
    if (
      !graphControlOutputs(from!).includes(edge.from.port) ||
      !graphControlInputs(to!).includes(edge.to.port)
    )
      controlError(from!.id, 'edge uses an undeclared control port');
    outgoing.get(from!.id)!.push(edge);
    incoming.get(to!.id)!.push(edge);
  }
  for (const node of nodes.values()) {
    const ports = graphControlOutputs(node);
    if (new Set(ports).size !== ports.length) controlError(node.id, 'duplicate control port');
    for (const port of ports) {
      budget.spend(outgoing.get(node.id)!.length);
      if (outgoing.get(node.id)!.filter((edge) => edge.from.port === port).length !== 1)
        controlError(node.id, `control output '${port}' must have exactly one edge`);
    }
    const inputs = graphControlInputs(node);
    if (new Set(inputs).size !== inputs.length) controlError(node.id, 'duplicate control input');
    if (
      isGraphLoop(node) &&
      incoming.get(node.id)!.filter((edge) => edge.to.port === 'continue').length !== 1
    )
      controlError(node.id, 'loop requires exactly one continuation edge');
    if (node.kind === 'Join')
      for (const port of inputs)
        if (incoming.get(node.id)!.filter((edge) => edge.to.port === port).length !== 1)
          controlError(node.id, `join input '${port}' must have exactly one edge`);
  }
  const normalEdges = graph.controlEdges.filter((edge) => !continuation(edge));
  const degrees = new Map(
    graph.nodes.map(({ id }) => [
      id,
      incoming.get(id)!.filter((edge) => !continuation(edge)).length
    ])
  );
  const queue = graph.nodes.filter(({ id }) => degrees.get(id) === 0).map(({ id }) => id);
  const order: string[] = [];
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index]!;
    order.push(id);
    for (const edge of outgoing.get(id)!) {
      budget.spend();
      if (continuation(edge)) continue;
      degrees.set(edge.to.nodeId, degrees.get(edge.to.nodeId)! - 1);
      if (!degrees.get(edge.to.nodeId)) queue.push(edge.to.nodeId);
    }
  }
  if (order.length !== nodes.size) controlError('', 'cycle outside a structured continuation');
  const walk = (start: string, stop?: string): Set<string> => {
    const found = new Set<string>();
    const pending = [start];
    for (let index = 0; index < pending.length; index++) {
      budget.spend();
      const id = pending[index]!;
      if (id === stop || found.has(id)) continue;
      found.add(id);
      for (const edge of outgoing.get(id)!) if (!continuation(edge)) pending.push(edge.to.nodeId);
    }
    return found;
  };
  if (walk(graph.entryNodeId).size !== nodes.size) controlError('', 'unreachable node');
  const loops: GraphLoopRegion[] = [];
  for (const node of nodes.values()) {
    if (!isGraphLoop(node)) continue;
    const bodyEdge = outgoing.get(node.id)!.find((edge) => edge.from.port === 'body')!;
    const doneEdge = outgoing.get(node.id)!.find((edge) => edge.from.port === 'done')!;
    const body = walk(bodyEdge.to.nodeId);
    const back = incoming.get(node.id)!.find((edge) => edge.to.port === 'continue')!;
    if (body.has(node.id) || body.has(doneEdge.to.nodeId) || !body.has(back.from.nodeId))
      controlError(node.id, 'loop body must return to its continuation without escaping to done');
    for (const id of body) {
      if (nodes.get(id)!.kind === 'End')
        controlError(id, 'End cannot terminate an active loop body');
      for (const edge of incoming.get(id)!) {
        budget.spend();
        if (!body.has(edge.from.nodeId) && edge !== bodyEdge)
          controlError(id, 'loop body has an external control entry');
      }
      for (const edge of outgoing.get(id)!) {
        budget.spend();
        if (!body.has(edge.to.nodeId) && edge !== back)
          controlError(id, 'loop body exits outside its continuation');
      }
    }
    loops.push({
      nodeId: node.id,
      body: order.filter((id) => body.has(id)),
      continueFrom: back.from.nodeId
    });
  }
  const owners = new Map(
    order.map((id) => [
      id,
      loops
        .filter((loop) => loop.body.includes(id))
        .sort((a, b) => b.body.length - a.body.length)
        .map((loop) => loop.nodeId)
    ])
  );
  for (const node of nodes.values()) {
    if (node.kind !== 'Break' && node.kind !== 'Continue') continue;
    const owner = owners
      .get(node.id)!
      .filter((id) => nodes.get(id)!.kind !== 'ToolLoop')
      .at(-1);
    const edge = outgoing.get(node.id)![0]!;
    if (
      !owner ||
      (node.kind === 'Continue' && (edge.to.nodeId !== owner || edge.to.port !== 'continue'))
    )
      controlError(node.id, `${node.kind} must target the innermost collection loop continuation`);
  }
  const joins: GraphJoinRegion[] = [];
  const usedSources = new Set<string>();
  for (const node of nodes.values()) {
    if (node.kind !== 'Join') continue;
    const config = node.config.join;
    const source = nodes.get(config.sourceNodeId);
    const branches = source && graphJoinBranches(source);
    if (
      !source ||
      !branches ||
      branches.length !== config.branches.length ||
      !branches.every((name) => config.branches.includes(name))
    )
      controlError(node.id, 'join does not match its branch source');
    if (usedSources.has(source!.id)) controlError(node.id, 'branch source has multiple joins');
    usedSources.add(source!.id);
    if (source!.kind === 'Parallel' && source!.config.parallel.joinNodeId !== node.id)
      controlError(node.id, 'parallel and join must reference one another');
    if (source!.kind !== 'Parallel' && config.mode !== 'any')
      controlError(node.id, 'exclusive branch join cannot wait for all branches');
    const occupied = new Set<string>();
    const regions = config.branches.map((name) => {
      const first = outgoing.get(source!.id)!.find((edge) => edge.from.port === name)!;
      const region = walk(first.to.nodeId, node.id);
      const tailEdge = incoming.get(node.id)!.find((edge) => edge.to.port === name)!;
      if (first.to.nodeId === node.id ? first !== tailEdge : !region.has(tailEdge.from.nodeId))
        controlError(node.id, `join branch '${name}' has a foreign tail`);
      for (const id of region) {
        if (occupied.has(id) || nodes.get(id)!.kind === 'End')
          controlError(id, 'branches overlap or terminate before their join');
        occupied.add(id);
        for (const edge of incoming.get(id)!) {
          budget.spend();
          if (!region.has(edge.from.nodeId) && edge !== first)
            controlError(id, 'branch has an external control entry');
        }
        for (const edge of outgoing.get(id)!) {
          budget.spend();
          if (!region.has(edge.to.nodeId) && edge !== tailEdge)
            controlError(id, 'branch bypasses its matching join input');
        }
      }
      return { name, nodes: order.filter((id) => region.has(id)), tail: tailEdge.from.nodeId };
    });
    joins.push({ nodeId: node.id, sourceNodeId: source!.id, mode: config.mode, branches: regions });
  }
  for (const node of nodes.values())
    if (node.kind === 'Parallel' && !usedSources.has(node.id))
      controlError(node.id, 'parallel requires a matching structured join');

  const available = new Map<string, Set<string>>();
  const edgeAvailable = new Map<ControlEdge, Set<string>>();
  for (const id of order) {
    const predecessors = incoming.get(id)!.filter((edge) => !continuation(edge));
    const sets = predecessors.map((edge) => edgeAvailable.get(edge)!);
    budget.spend(sets.reduce((sum, set) => sum + set.size, 0));
    const join = joins.find((region) => region.nodeId === id);
    const before =
      join?.mode === 'all' ? new Set(sets.flatMap((set) => [...set])) : intersection(sets);
    available.set(id, before);
    const node = nodes.get(id)!;
    for (const edge of outgoing.get(id)!) {
      budget.spend(before.size + 1);
      const after = new Set(before);
      if (edge.from.port !== 'error' && !(isGraphLoop(node) && edge.from.port === 'body'))
        after.add(id);
      edgeAvailable.set(edge, after);
    }
  }
  // Every continuation must originate within its owner's compiled region.
  if (graph.controlEdges.length - normalEdges.length !== loops.length)
    controlError('', 'unowned continuation edge');
  return { nodes, incoming, outgoing, order, loops, joins, available, edgeAvailable, owners };
}
