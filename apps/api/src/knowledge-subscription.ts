import { basename, dirname } from 'node:path';
import { isKnowledgeSubscription, knowledgeSessionConfig } from '@keeco/contracts';
import type { BoundSessionPlugin, RunRecord } from '@keeco/agent-runtime';
import { z } from 'zod';
import type { HostBundle } from './builtin-bundles.js';
import { materialize, realDirectory, type SkillSnapshot } from './framework-skill-files.js';
import { producerTools, type ProducerToolOptions } from './producer-tools.js';

type Configuration = { configuration: Record<string, string>; networkHosts: string[] };

/** Only the configured desktop host can supply the crawler and its network allowlist. */
export class KnowledgeSubscriptionHost {
  private snapshot?: { parent: string; name: string; upload: SkillSnapshot };
  constructor(
    private readonly directory: string,
    private readonly settings: Configuration
  ) {}

  async initialize(bundle: HostBundle) {
    const parent = await realDirectory(
      dirname(this.directory),
      basename(this.directory),
      'packages'
    );
    const name = bundle.supply.digest.slice(7);
    const upload = {
      files: bundle.supply.files.map((file) => ({
        path: file.path,
        base64: Buffer.from(file.content).toString('base64')
      }))
    };
    const directory = await materialize(parent, name, upload);
    this.snapshot = { parent, name, upload };
    return { directory, configuration: this.settings.configuration };
  }

  async validateProgram(id: string) {
    if (id !== 'bundle.knowledge-subscription' || !this.snapshot)
      throw Error('knowledge_plugin_dispatch_required');
    const { parent, name, upload } = this.snapshot;
    await materialize(parent, name, upload);
  }
}

// Use the owner-validated snapshot sealed for this run, even after the plan is edited.
export function knowledgeBriefArguments(
  args: Record<string, unknown>,
  composition:
    | ReadonlyArray<{ selection: BoundSessionPlugin['selection']; entry: { config?: unknown } }>
    | undefined
) {
  const entry = composition?.find((row) => isKnowledgeSubscription(row.selection));
  const { plan } = knowledgeSessionConfig.parse(entry?.entry.config ?? {});
  if (
    entry &&
    isKnowledgeSubscription(entry.selection) &&
    entry.selection.config?.planId !== plan?.id
  )
    throw Error('订阅方案与本次会话不匹配，请重新选择。');
  if (!plan) return args;
  return {
    ...args,
    sources: plan.sources,
    request: plan.focus ? `${args.request}\n\n订阅方案关注点：${plan.focus}` : args.request
  };
}

export function knowledgeTools(options: ProducerToolOptions, networkHosts: string[]) {
  const file = options.bundle.supply.files.find((f) => f.path === 'engine/catalog.json');
  if (!file) throw Error('knowledge_tool_catalog_missing');
  const catalog = z
    .object({
      tools: z.array(
        z.object({
          name: z.enum(['knowledge.brief', 'knowledge.video']),
          description: z.string(),
          inputSchema: z.record(z.string(), z.unknown())
        })
      )
    })
    .parse(JSON.parse(new TextDecoder().decode(file.content)));
  return producerTools(
    'knowledge-subscription',
    options,
    'engine/host-adapter.mjs',
    catalog.tools.map((tool) => ({
      id: tool.name,
      description: tool.description,
      schema: z.fromJSONSchema(tool.inputSchema) as z.ZodObject,
      sideEffect: 'external-unknown',
      display: {
        provider: '知识订阅',
        operation: tool.name === 'knowledge.brief' ? '生成简报' : '制作视频'
      },
      resources: 'host',
      readOnlyBrowser: () => true,
      networkHosts,
      ...(tool.name === 'knowledge.brief'
        ? {
            engineArguments: (args: Record<string, unknown>, run: RunRecord) =>
              knowledgeBriefArguments(args, run.binding?.pluginComposition)
          }
        : {}),
      capabilities: [
        'model.chat',
        'artifacts.write',
        'progress.report',
        'artifacts.deliver',
        ...(tool.name === 'knowledge.brief'
          ? ['network.request']
          : ['artifacts.context', 'artifacts.read', 'speech.synthesize', 'ids.allocate'])
      ]
    }))
  ).filter((tool) => tool.id !== 'knowledge.video' || !!options.configuration['videoRoot']);
}
