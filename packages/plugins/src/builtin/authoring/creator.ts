import { localizedText } from '@keeco/contracts';
import { currentModelInvocationOrigin } from '@keeco/agent-runtime';
import { authoringRequirementsSchema } from '@keeco/authoring-guidance';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  CreatorError,
  type CreatorActor,
  type CreatorPin,
  type CreatorJob,
  type CreatorTestEvidence,
  type CreatorRegistry,
  type CreatorService
} from '@keeco/creator-runtime';
import type { BuiltinToolContribution } from '../types.js';

/**
 * Shared support for the agent and skill authoring modules: the creator
 * draft/evidence surface is generic over the registry contribution that
 * declares a command (`agent-creator`, `skill-creator`). The modules bind
 * their own command names; this file owns the definitions once.
 */

function modelPin({
  plugin,
  version,
  digest,
  configDigest
}: Pick<CreatorPin, 'plugin' | 'version' | 'digest' | 'configDigest'>) {
  return { plugin, version, digest, configDigest };
}

/** Executable archive locations remain host-owned; models need only binding metadata. */
export function creatorModelPins(pins: Record<string, CreatorPin>) {
  return Object.fromEntries(Object.entries(pins).map(([key, pin]) => [key, modelPin(pin)]));
}

function evidenceSummary(evidence: CreatorTestEvidence) {
  // Older model receipts already contain only identity/verdict metadata.
  // Replaying them must remain idempotent and must not invent test results.
  if (!evidence || !Array.isArray(evidence.results)) return evidence;
  return {
    ...evidence,
    results: evidence.results.map(({ output: _output, toolEvidence: _tools, ...result }) => result)
  };
}

export function creatorModelJob(job: CreatorJob, full = false) {
  const { input, repairs, modelOrigin: _modelOrigin, ...state } = job;
  return {
    ...state,
    // Current artifact content is authoritative after automatic repairs. The
    // original input and repair transcripts are retained by the host and can
    // be requested explicitly, not repeated in every status/read receipt.
    ...(full || !job.artifacts.length ? { input } : {}),
    detailReadArguments: { jobId: job.id, detail: 'full' },
    ...(repairs
      ? {
          repairs: full
            ? repairs
            : repairs.map(
                ({
                  instructionBefore: _before,
                  instructionAfter: _after,
                  baseline,
                  evidence,
                  ...repair
                }) => ({
                  ...repair,
                  baseline: evidenceSummary(baseline),
                  ...(evidence ? { evidence: evidenceSummary(evidence) } : {})
                })
              )
        }
      : {}),
    pins: creatorModelPins(job.pins),
    optimizationPins: Object.fromEntries(
      Object.entries(job.optimizationPins ?? {}).map(([kind, pin]) => [kind, modelPin(pin)])
    ),
    // Compiled snapshots duplicate instructions, schemas and dependency
    // archives in every tool reply. Keep authoring content and real test
    // evidence; immutable executable details stay in the host's store.
    artifacts: job.artifacts.map(
      ({
        candidate,
        evidence,
        benchmark: _benchmark,
        draft: { authoring: _authoring, ...draft },
        ...artifact
      }) => ({
        ...artifact,
        draft,
        ...(evidence ? { evidence: full ? evidence : evidenceSummary(evidence) } : {}),
        ...(candidate ? { candidate: { id: candidate.id, digest: candidate.digest } } : {})
      })
    )
  };
}

/** Apply the same host/model boundary when replaying older saved tool receipts. */
export function creatorModelReceipt(tool: string, receipt: unknown, full = false): unknown {
  if (!/^(agent|skill)_(creator|optimizer)_/.test(tool)) return receipt;
  const record = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
  const project = (value: unknown): unknown => {
    if (
      !record(value) ||
      !record(value.pins) ||
      !Array.isArray(value.artifacts) ||
      !value.artifacts.every((artifact) => record(artifact) && record(artifact.draft))
    )
      return value;
    const job = creatorModelJob(value as unknown as CreatorJob, full);
    if (
      !/^(agent|skill)_creator_(create|revise|test|prepare_publication|record_requirements)$/.test(
        tool
      )
    )
      return job;
    // Mutation receipts identify the saved revision. Full editable content is
    // available through read, rather than copied after every state transition.
    const { input: _input, ...status } = job;
    return {
      ...status,
      ...(!job.artifacts.length ? { input: job.input } : {}),
      contentReadTool: tool.replace(
        /_(create|revise|test|prepare_publication|record_requirements)$/,
        '_read'
      ),
      artifacts: job.artifacts.map(
        ({ content: _content, examples: _examples, evidence, ...artifact }) => ({
          ...artifact,
          ...(evidence
            ? {
                evidence: tool.endsWith('_test')
                  ? evidence
                  : {
                      id: evidence.id,
                      passed: evidence.passed,
                      candidateDigest: evidence.candidateDigest,
                      executionId: evidence.executionId
                    }
              }
            : {})
        })
      )
    };
  };
  if (!record(receipt)) return receipt;
  // Native tool receipts may wrap their returned value; preserve both forms.
  if (record(receipt.value))
    return { ...receipt, value: creatorModelReceipt(tool, receipt.value, full) };
  return {
    ...receipt,
    ...('creation' in receipt ? { creation: project(receipt.creation) } : {}),
    ...(Array.isArray(receipt.creations) ? { creations: receipt.creations.map(project) } : {})
  };
}

export interface CreatorMcpOptions {
  registry: CreatorRegistry;
  service(): CreatorService;
  /** Live model, Skill and tool inventory under this user's actual authority. */
  catalog(actor: CreatorActor): Promise<Record<string, unknown>>;
}

/** All contributed tools stop at private drafts/evidence/confirmation proposals.
 * No human decision or domain commit is exposed by this catalog. */
export function creatorSessionOwnedTools(registry: CreatorRegistry): string[] {
  return registry
    .commands()
    .flatMap((command) =>
      [
        'catalog',
        'create',
        'read',
        'record_requirements',
        'revise',
        'test',
        'prepare_publication'
      ].map((operation) => `${command.name.replaceAll('-', '_')}_${operation}`)
    );
}

interface CreatorTool {
  display: { provider: string; operation: string };
  name: string;
  description: string;
  schema: z.ZodObject;
  mutates: boolean;
  run(
    actor: CreatorActor,
    input: Record<string, unknown>,
    signal?: AbortSignal,
    sourceInputSeq?: number
  ): Promise<Record<string, unknown>>;
}

/** Single definition for the actual MCP server and the in-process tool bridge.
 * There is intentionally no confirm/publish tool: only the authenticated
 * human interaction owner can consume a prepared publication decision. */
export function creatorMcpTools(options: CreatorMcpOptions, commandName: string): CreatorTool[] {
  const command = options.registry.commands().find((entry) => entry.name === commandName);
  if (!command) throw new CreatorError('creator_command_unavailable');
  const prefix = commandName.replaceAll('-', '_');
  const entityId = z.string().uuid();
  const versioned = z.strictObject({
    jobId: entityId,
    expectedVersion: z.number().int().nonnegative()
  });
  const ownJob = async (actor: CreatorActor, id: string) => {
    const job = await options.service().get(actor, id);
    if (job.command !== commandName) throw new CreatorError('creator_command_mismatch');
    return job;
  };
  const available = () => {
    if (!options.registry.commands().some((entry) => entry.name === commandName))
      throw new CreatorError('creator_command_unavailable');
  };
  const definitions: CreatorTool[] = [
    {
      name: `${prefix}_catalog`,
      display: { provider: command.title, operation: '查看可用资源' },
      mutates: false,
      schema: z.strictObject({}),
      description: `读取 /${commandName} 已授权的创建资源与操作指令。${command.description}。先从此处开始，全程留在当前会话。`,
      async run(actor) {
        available();
        return {
          command: options.registry.commands().find((entry) => entry.name === commandName),
          resources: await options.catalog(actor)
        };
      }
    },
    {
      name: `${prefix}_create`,
      display: { provider: command.title, operation: '保存草稿' },
      mutates: true,
      schema: z.strictObject({
        requestKey: z.string().min(1).max(200),
        input: z.record(z.string(), z.unknown())
      }),
      description: `通过 /${commandName} 创建私有草稿。先读取目录获取输入结构；requestKey 是重试时复用的非秘密请求别名，不是实体 ID。此操作不会发布。${command.instruction}`,
      async run(actor, input, signal, sourceInputSeq) {
        available();
        return {
          creation: await options
            .service()
            .create(
              actor,
              commandName,
              input['input'] as Record<string, unknown>,
              String(input['requestKey']),
              signal,
              sourceInputSeq
            )
        };
      }
    },
    {
      name: `${prefix}_read`,
      display: { provider: command.title, operation: '读取创建进度' },
      mutates: false,
      schema: z.strictObject({
        jobId: entityId.optional(),
        detail: z.enum(['summary', 'full']).optional()
      }),
      description: `读取本会话已保存的创建草稿、测试结论、待用户确认事项和发布回执。默认返回当前可编辑内容及逐项评价，不重复原始创建输入、测试输出、网页正文及修复历史全文。需要排查具体测试或取得完整修订输入时，指定 jobId 和 detail="full" 读取完整证据；后续历史回放仍使用摘要，原始记录保留。省略 jobId 可找回已有工作，避免重复创建。`,
      async run(actor, input) {
        available();
        if (input['detail'] === 'full' && !input['jobId'])
          throw new CreatorError('creator_job_required');
        return input['jobId']
          ? { creation: await ownJob(actor, String(input['jobId'])) }
          : {
              creations: (await options.service().list(actor)).filter(
                (job) => job.command === commandName
              )
            };
      }
    },
    {
      name: `${prefix}_record_requirements`,
      display: { provider: command.title, operation: '记录需求' },
      description: `保存本会话简短的任务需求、约束、待澄清项、用户明确拒答的事项及假设。这些是模型整理的笔记，不是发布授权或长期偏好。先读取已有笔记，不重复追问已拒答的问题，不写入秘密或隐藏评测用例。修改笔记会使旧测试及确认失效。此操作不会向用户提问。`,
      schema: z.strictObject({
        jobId: z.string().uuid(),
        expectedVersion: z.number().int().nonnegative(),
        requirements: authoringRequirementsSchema
      }),
      mutates: true,
      async run(actor, input) {
        await ownJob(actor, String(input['jobId']));
        return {
          creation: creatorModelJob(
            await options
              .service()
              .recordRequirements(
                actor,
                String(input['jobId']),
                Number(input['expectedVersion']),
                authoringRequirementsSchema.parse(input['requirements'])
              )
          )
        };
      }
    },
    {
      name: `${prefix}_revise`,
      display: { provider: command.title, operation: '修订草稿' },
      mutates: true,
      schema: versioned.extend({ input: z.record(z.string(), z.unknown()) }),
      description: `按命令输入结构修订已有私有草稿，保留实体身份，使旧测试及确认失效。input 是完整替换而非局部补丁：先用 read(jobId, detail="full") 取得完整 input 和实时版本，再只修改必要字段；必须保留未要求修改的 newSkills、skillIds、研究范围和样例，省略未发布技能会移除其关联。仅发布技能后仍可修订保留的智能体：保持已发布 newSkills 项不变以复用精确修订，修改技能草稿则使用新的 key。不会覆盖已发布内容，省略的已发布资源仍在结果中显示。未确定结果的写入必须先收敛。`,
      async run(actor, input, signal) {
        available();
        await ownJob(actor, String(input['jobId']));
        return {
          creation: await options
            .service()
            .revise(
              actor,
              String(input['jobId']),
              Number(input['expectedVersion']),
              input['input'] as Record<string, unknown>,
              signal
            )
        };
      }
    },
    {
      name: `${prefix}_test`,
      display: { provider: command.title, operation: '测试草稿' },
      mutates: true,
      schema: versioned,
      description: `通过已授权运行环境执行冻结的草稿样例，先测试新增依赖技能，再测试智能体。这可能消耗模型预算；只有返回的执行证据才能证明结果。`,
      async run(actor, input, signal) {
        available();
        await ownJob(actor, String(input['jobId']));
        return {
          creation: await options
            .service()
            .test(actor, String(input['jobId']), Number(input['expectedVersion']), signal)
        };
      }
    },
    {
      name: `${prefix}_prepare_publication`,
      display: { provider: command.title, operation: '准备发布确认' },
      mutates: true,
      schema: versioned.extend({
        artifactKeys: z.array(z.string().min(1).max(200)).min(1).max(100).optional()
      }),
      description: `准备可供用户审阅的个人库发布。省略 artifactKeys 表示全部未发布产物；也可填写 read 返回的精确产物 key，仅审阅所选产物，例如先发布技能并保留智能体草稿。必需且未发布的依赖会自动纳入并显示。确认卡显示在当前会话右侧“产物与变更”中；窄屏也通过顶部同名入口打开。成功后结束当前回复，让用户操作卡片，不再调用 session.question，也不再创建草稿或确认。此操作不会确认或发布，持久回执返回前不得声称已发布。`,
      async run(actor, input) {
        available();
        await ownJob(actor, String(input['jobId']));
        return {
          creation: await options
            .service()
            .prepare(
              actor,
              String(input['jobId']),
              Number(input['expectedVersion']),
              input['artifactKeys'] as string[] | undefined,
              'model'
            )
        };
      }
    }
  ];
  return definitions.map((tool) => ({
    ...tool,
    async run(...args) {
      const result = await tool.run(...args);
      const command = result['command'] as { pin: CreatorPin } | undefined;
      if (command) result['command'] = { ...command, pin: modelPin(command.pin) };
      return creatorModelReceipt(tool.name, result, args[1]['detail'] === 'full') as Record<
        string,
        unknown
      >;
    }
  }));
}

/** The host binds an authenticated principal and Session for this connection. */
export function createCreatorMcpServer(
  options: CreatorMcpOptions,
  commandName: string,
  actor: CreatorActor
): McpServer {
  const server = new McpServer({ name: `keeco-${commandName}`, version: '0.1.0' });
  for (const tool of creatorMcpTools(options, commandName))
    server.registerTool(
      tool.name,
      {
        title: `${localizedText(tool.display.provider)} · ${localizedText(tool.display.operation)}`,
        description: tool.description,
        inputSchema: tool.schema,
        annotations: { readOnlyHint: !tool.mutates, destructiveHint: false }
      },
      async (args, context) => {
        try {
          const result = await tool.run(actor, tool.schema.parse(args), context.mcpReq.signal);
          return {
            structuredContent: result,
            content: [{ type: 'text' as const, text: JSON.stringify(result) }]
          };
        } catch (error) {
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: error instanceof Error ? error.message : '创建操作失败'
              }
            ]
          };
        }
      }
    );
  return server;
}

/**
 * The native tool bridge for the given registry commands. Callers name the
 * commands their module owns (`agent-creator`, `skill-creator`) so each module
 * contributes only its own operations.
 */
export function createCreatorNativeTools(
  options: CreatorMcpOptions,
  commandNames: readonly string[]
): BuiltinToolContribution[] {
  // A composition may mount only a subset of the registry's commands; an
  // unmounted command contributes nothing (never a construction failure).
  const mounted = new Set(options.registry.commands().map((command) => command.name));
  return commandNames
    .filter((commandName) => mounted.has(commandName))
    .flatMap((commandName) =>
      creatorMcpTools(options, commandName).map((tool) => ({
        id: tool.name,
        display: tool.display,
        description: tool.description,
        schema: tool.schema,
        sideEffect: tool.mutates ? ('idempotent' as const) : ('none' as const),
        // One test operation includes dependency tests and bounded automatic
        // repairs. The generic 60-second command window cannot own that work.
        ...(tool.name.endsWith('_test') ? { executionTimeoutMs: 15 * 60_000 } : {}),
        async run(input, run, signal) {
          const principal = run.input.principal;
          const sessionId = run.input.sessionContext?.sessionId;
          if (!principal || principal.subject.kind !== 'user' || !sessionId)
            throw new CreatorError('creator_session_required');
          const modelOrigin = currentModelInvocationOrigin();
          return tool.run(
            {
              tenantId: principal.tenantId,
              userId: principal.subject.id,
              sessionId,
              ...(modelOrigin ? { modelOrigin } : {})
            },
            input,
            signal,
            run.input.sessionContext?.answeringInputSeq
          );
        }
      }))
    );
}
