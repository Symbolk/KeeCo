import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile
} from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decisionTools } from './decision-tools.mjs';
import { bundleLayout } from './bundle-layout.mjs';
import { packageFiles } from './compile-plugin.mjs';
import { lock } from '../engine/toolchain.mjs';

const sha = (value) => createHash('sha256').update(value).digest('hex');
export const upstreamModule = (root, file) => import(pathToFileURL(join(root, file)).href);

async function documentAt(source, directory, name) {
  const root = await realpath(source);
  if (isAbsolute(directory) || directory.split(/[\\/]/).includes('..'))
    throw Error('Expected project-relative workflowDirectory');
  const path = resolve(root, directory, name);
  if (!path.startsWith(root + sep) || (await realpath(path)) !== path)
    throw Error('Workflow document must stay inside the authorized project');
  const info = await stat(path);
  if (!info.isFile() || info.size > 4_000_000) throw Error('Invalid workflow document: ' + name);
  return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
}

async function adapt(adaptation, host, workflow, catalog, evidence, attempt) {
  const context = JSON.stringify({
    run_id: attempt.id,
    resume_revision: 0,
    context_revision: 0,
    available_tools: ['propose_bindings', 'needs_evidence', 'unsupported'],
    plan: workflow,
    catalog,
    evidence
  });
  if (Buffer.byteLength(context) > 95000)
    throw Error('Narrow the workflow evidence before model adaptation');
  const response = await host.call('model.chat', {
    messages: [
      {
        role: 'system',
        content: [
          adaptation.graphInstructions,
          adaptation.widgetInstructions,
          adaptation.formStateInstructions,
          'Use exactly one native decision tool and its declared argument schema. Pass run_id, resume_revision, context_revision and the decision fields directly as named tool arguments. For read nodes bind only page.path. For each identity pointer return a JSON Pointer string such as /username, never a selector object. Omit unneeded optional properties. For a navigation to a readback detail page, replace the observed record identifier with the corresponding {nodeArgument} when the graph supplies it.'
        ].join('\n')
      },
      { role: 'user', content: context }
    ],
    max_tokens: 8192,
    tools: decisionTools(workflow, attempt.id)
  });
  const calls = response.tool_calls ?? [];
  let decision;
  if (calls.length) {
    if (
      calls.length !== 1 ||
      !['propose_bindings', 'needs_evidence', 'unsupported'].includes(calls[0].function.name)
    )
      throw Error('Expected one MCPWorkflow adaptation decision');
    const { run_id, resume_revision, context_revision, ...payload } = JSON.parse(
      calls[0].function.arguments
    );
    decision = {
      run_id,
      resume_revision,
      context_revision,
      tool: calls[0].function.name,
      arguments_json: JSON.stringify(payload)
    };
  } else {
    decision = JSON.parse(
      (response.content ?? '').trim().replace(/^`{3}(?:json)?\s*|\s*`{3}$/gi, '')
    );
  }
  await mkdir(attempt.directory, { recursive: true, mode: 0o700 });
  await writeFile(
    join(attempt.directory, 'decision.json'),
    JSON.stringify(decision, null, 2) + '\n',
    { flag: 'wx', mode: 0o600 }
  );
  if (
    decision.run_id !== attempt.id ||
    decision.resume_revision !== 0 ||
    decision.context_revision !== 0
  )
    throw Error('MCPWorkflow adaptation decision belongs to a different revision');
  const payload = JSON.parse(decision.arguments_json);
  if (['needs_evidence', 'unsupported'].includes(decision.tool))
    return { status: decision.tool, details: payload, adaptationId: attempt.id };
  if (decision.tool !== 'propose_bindings') throw Error('Invalid MCPWorkflow adaptation decision');
  return { proposal: payload };
}

export async function compileWorkflow({
  source,
  profile,
  root,
  output,
  args,
  attempt,
  host,
  assertCurrent
}) {
  const { buildCompilerRuntime } = await upstreamModule(root, lock.compiler);
  const adaptation = await upstreamModule(root, lock.adaptation);
  const load = (name) => documentAt(source, args.workflowDirectory ?? '.', name);
  const inline =
    args.workflow !== undefined || args.catalog !== undefined || args.evidence !== undefined;
  if (
    (inline && !(args.workflow && args.catalog && args.evidence)) ||
    (inline && args.workflowDirectory !== undefined)
  )
    throw Error(
      'Provide workflow, catalog and evidence together, or a project-relative workflowDirectory'
    );
  const workflow = inline ? args.workflow : await load('workflow.json');
  const catalog = inline ? args.catalog : await load('catalog.json');
  const evidence = inline ? { ...args.evidence } : await load('evidence/evidence.json');
  if (inline && evidence.plan_sha256 === undefined)
    evidence.plan_sha256 = sha(JSON.stringify(workflow));
  let proposal = args.proposal;
  if (!proposal && !inline) {
    try {
      proposal = await load('evidence/proposal.json');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  if (!proposal) {
    const { validateGraph } = await upstreamModule(root, 'runtime/contract.mjs');
    validateGraph(workflow, catalog);
    if (
      evidence.schema !== 'mcp.graph-evidence/2' ||
      evidence.plan_sha256 !== sha(JSON.stringify(workflow))
    )
      throw Error('MCPWorkflow evidence does not match the task graph');
    const decision = await adapt(adaptation, host, workflow, catalog, evidence, attempt);
    if (!decision.proposal) return decision;
    proposal = decision.proposal;
  }
  const bindings = adaptation.validateGraphProposal(proposal, workflow, catalog, evidence);
  await assertCurrent();
  await mkdir(dirname(output), { recursive: true });
  const stage = await mkdtemp(join(dirname(output), '.workflow-'));
  try {
    const json = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n');
    for (const [name, value] of Object.entries({ workflow, catalog, bindings }))
      await json(join(stage, name + '.json'), value);
    const pkg = join(stage, 'plugin');
    await mkdir(pkg);
    const report = await buildCompilerRuntime({
      workflow: join(stage, 'workflow.json'),
      catalog: join(stage, 'catalog.json'),
      bindings: join(stage, 'bindings.json'),
      out: join(pkg, 'contracts')
    });
    if (report.compiler_sha256 !== lock.compilerSha256)
      throw Error('MCPWorkflow compiler digest changed');
    const layout = bundleLayout(profile, workflow);
    for (const [file, value] of Object.entries(layout)) await json(join(pkg, file), value);
    await mkdir(join(pkg, 'runtime'));
    for (const [file, digest] of Object.entries(lock.runtimeFiles)) {
      const bytes = await readFile(join(root, 'runtime', file));
      if (sha(bytes) !== digest) throw Error('MCPWorkflow Runtime file changed: ' + file);
      await writeFile(join(pkg, 'runtime', file), bytes);
    }
    await mkdir(join(pkg, 'skills/use-compiled-plugin'), { recursive: true });
    await copyFile(
      new URL('./engine/SKILL.md', import.meta.url),
      join(pkg, 'skills/use-compiled-plugin/SKILL.md')
    );
    await copyFile(
      new URL('./engine/driver.mjs', import.meta.url),
      join(pkg, 'runtime/driver.mjs')
    );
    await copyFile(new URL('./engine/plugin.mjs', import.meta.url), join(pkg, 'index.mjs'));
    await json(join(pkg, 'provenance.json'), {
      schema: 'keeco.mcpworkflow/2',
      commit: lock.commit,
      profile,
      bundleRevision: report.bundle_revision
    });
    const parsed = await host.call('plugins.validate', { files: await packageFiles(pkg) });
    await assertCurrent();
    await rename(pkg, output);
    return {
      ...parsed,
      workflowId: workflow.id,
      bundleRevision: report.bundle_revision,
      nodes: report.nodes,
      validation: report.validation
    };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
