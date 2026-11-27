import { isDeepStrictEqual } from 'node:util';
import { validateWorkflow } from './workflow.mjs';

const operationKey = ({ method, path }) => method + ' ' + path;
const selectionKey = (operation) => JSON.stringify([operationKey(operation), operation.toolName]);

export function draftTargets({ identity, steps }) {
  const operations = [
    identity,
    ...steps.flatMap(({ operation, verify }) => [operation, verify?.operation])
  ];
  return [
    ...new Map(
      operations.filter(Boolean).map((operation) => [selectionKey(operation), operation])
    ).values()
  ];
}

function selectOperation(extracted, operation) {
  const matches = (request) => request && operationKey(request) === operationKey(operation);
  const interfaces = extracted.interfaces.filter(
    (site) => site.method === operation.method && site.matchedPaths.includes(operation.path)
  );
  const runtime = extracted.tools.filter(({ runtime }) => matches(runtime.entry.request));
  const candidates = runtime.length
    ? runtime.map(({ name, runtime, evidence }) => ({
        ...runtime,
        locations: [
          ...(evidence ?? []),
          ...interfaces.filter((site) => site.tools.includes(name)).map((site) => site.evidence)
        ]
      }))
    : interfaces
        .filter((site) => matches(site.draft?.entry.request))
        .map(({ draft, evidence }) => ({
          ...draft,
          locations: [evidence],
          provisional: true
        }));
  const compatible = candidates.filter(
    ({ compatible, entry }) =>
      compatible && (!operation.toolName || operation.toolName === entry.name)
  );
  const first = compatible[0];
  const locations = (
    first
      ? compatible.flatMap((candidate) => candidate.locations)
      : interfaces.map((site) => site.evidence)
  ).filter(({ path, start }) => path && start);
  if (extracted.nextOffset !== null || extracted.nextInterfaceOffset !== null)
    return { reason: 'analysis_truncated', locations };
  if (!first) {
    const exists =
      !operation.toolName || candidates.some(({ entry }) => entry.name === operation.toolName);
    return {
      reason: exists && candidates.length ? 'request_incompatible' : 'request_unresolved',
      locations
    };
  }
  if (
    compatible.some((candidate) => !isDeepStrictEqual(candidate.entry.request, first.entry.request))
  )
    return {
      reason: 'request_ambiguous',
      locations,
      alternatives: compatible.map(({ entry }) => ({
        toolName: entry.name,
        request: entry.request
      }))
    };
  return { entry: first.entry, provisional: first.provisional, locations };
}

export async function createWorkflowDraft({ root, extracted, task, requestBasePath = '' }) {
  const tools = new Map();
  const sources = new Map();
  const evidenceRefs = {};
  const missing = [];
  const selections = new Map(
    draftTargets(task).map((operation) => [
      selectionKey(operation),
      selectOperation(extracted, operation)
    ])
  );

  function include(node, role, operation) {
    if (!operation) {
      missing.push({ node, role, kind: 'request', reason: 'operation_required', locations: [] });
      return 'unresolved_' + node + '_' + role;
    }
    const { entry, provisional, locations, reason, alternatives } = selections.get(
      selectionKey(operation)
    );
    if (reason || provisional) {
      missing.push({
        node,
        role,
        kind: 'request',
        operation,
        reason: reason ?? 'request_contract_unconfirmed',
        locations,
        ...(alternatives ? { alternatives } : {})
      });
    }
    if (!entry) return 'unresolved_' + node + '_' + role;
    tools.set(entry.name, {
      name: entry.name,
      request: { ...entry.request, path: requestBasePath + entry.request.path }
    });
    const source = extracted.sourceEvidence.items.find((item) =>
      locations.some(({ path, start }) => path === item.path && start === item.line)
    );
    if (source) {
      sources.set(source.id, source);
      if (!Object.hasOwn(evidenceRefs, node)) evidenceRefs[node] = [];
      if (!evidenceRefs[node].includes(source.id)) evidenceRefs[node].push(source.id);
    } else if (role === 'action') {
      missing.push({ node, role, kind: 'source', operation, locations });
    }
    return entry.name;
  }

  function needNetwork(node, tool) {
    const request = tools.get(tool)?.request;
    if (request)
      missing.push({ node, kind: 'network', tool, method: request.method, path: request.path });
  }

  const identityTool = task.identity && include('identity', 'identity', task.identity);
  if (identityTool) needNetwork('identity', identityTool);
  else missing.push({ node: 'identity', kind: 'identity', reason: 'identity_operation_required' });

  const nodes = task.steps.map(({ operation, dependsOn, verify, ...step }, index) => {
    const tool = include(step.id, 'action', operation);
    const request = tools.get(tool)?.request;
    const body = step.type === 'form' && request?.body?.arg;
    const fields = Object.keys(step.fields ?? {});
    const formArguments =
      body && fields.length
        ? {
            [body]: {
              object: Object.fromEntries(
                fields.map((field) => [
                  field,
                  { from: 'fields', path: '/' + field.replaceAll('~', '~0').replaceAll('/', '~1') }
                ])
              )
            }
          }
        : {};
    const node = {
      ...step,
      tool,
      arguments: step.arguments ?? formArguments,
      depends_on: dependsOn ?? (index ? [task.steps[index - 1].id] : [])
    };
    if (step.type === 'form') node.input = step.input ?? {};
    if (verify) {
      const { operation, ...check } = verify;
      node.verify = {
        ...check,
        tool: include(node.id, 'readback', operation),
        arguments: check.arguments ?? {}
      };
    }
    missing.push({ node: node.id, kind: 'page' });
    needNetwork(node.id, node.type === 'read' ? tool : node.verify?.tool);
    return node;
  });
  const workflow = {
    schema: 'mcp.workflow/2',
    id: task.id,
    description: task.description,
    input_schema: task.inputSchema ?? { type: 'object' },
    nodes
  };
  const catalog = { tools: [...tools.values()] };
  const evidence = {
    schema: 'mcp.graph-evidence/2',
    items: [...sources.values()],
    source_refs: evidenceRefs,
    ...(identityTool && tools.has(identityTool) ? { identity_tool: identityTool } : {})
  };
  const validation = await validateWorkflow({ root, args: { workflow, catalog, evidence } });
  return {
    status: validation.status === 'invalid' ? 'incomplete_draft' : 'awaiting_evidence',
    workflow,
    catalog,
    evidence,
    validation,
    ...(identityTool && tools.has(identityTool) ? { identityTool } : {}),
    evidenceRefs,
    missing
  };
}
