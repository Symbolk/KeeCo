import { authoringRequirementsSchema } from '@keeco/authoring-guidance';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  CreatorError,
  type CreatorActor,
  type CreatorPin,
  type CreatorJob,
  type CreatorRegistry,
  type CreatorService
} from '@keeco/creator-runtime';
import type { NativeAgentToolContribution } from './native-agent-tools.js';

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

export function creatorModelJob(job: CreatorJob) {
  return {
    ...job,
    pins: creatorModelPins(job.pins),
    optimizationPins: Object.fromEntries(
      Object.entries(job.optimizationPins ?? {}).map(([kind, pin]) => [kind, modelPin(pin)])
    ),
    // Compiled snapshots duplicate instructions, schemas and dependency
    // archives in every tool reply. Keep authoring content and real test
    // evidence; immutable executable details stay in the host's store.
    artifacts: job.artifacts.map(
      ({ candidate, draft: { authoring: _authoring, ...draft }, ...artifact }) => ({
        ...artifact,
        draft,
        ...(candidate ? { candidate: { id: candidate.id, digest: candidate.digest } } : {})
      })
    )
  };
}

/** Apply the same host/model boundary when replaying older saved tool receipts. */
export function creatorModelReceipt(tool: string, receipt: unknown): unknown {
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
    const job = creatorModelJob(value as unknown as CreatorJob);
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
  if (record(receipt.value)) return { ...receipt, value: creatorModelReceipt(tool, receipt.value) };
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
      display: { provider: command.titleEn ?? command.title, operation: 'catalog' },
      mutates: false,
      schema: z.strictObject({}),
      description: `Read the authorized creation resources and instructions for /${commandName}. ${command.description}. Start here and keep all steps in the current conversation.`,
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
      display: { provider: command.titleEn ?? command.title, operation: 'create' },
      mutates: true,
      schema: z.strictObject({
        requestKey: z.string().min(1).max(200),
        input: z.record(z.string(), z.unknown())
      }),
      description: `Create private drafts through /${commandName}. Read its catalog for the input schema. requestKey is a stable non-secret request alias for retries, not an entity ID. This never publishes. ${command.instruction}`,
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
      display: { provider: command.titleEn ?? command.title, operation: 'read' },
      mutates: false,
      schema: z.strictObject({ jobId: entityId.optional() }),
      description:
        'Read durable creation drafts, test evidence, pending human confirmation and publication receipts in this conversation. Omit jobId to recover prior work before creating again.',
      async run(actor, input) {
        available();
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
      display: { provider: command.titleEn ?? command.title, operation: 'record requirements' },
      description:
        'Save concise task requirements, constraints, open questions, explicit declined topics and assumptions from this conversation. These are model-authored notes, never publication authority or long-term preferences. Read existing notes first; do not re-ask declined questions. Do not include secrets or hidden evaluation cases. Changed notes invalidate prior tests and confirmation. Does not send a question to the user.',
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
      display: { provider: command.titleEn ?? command.title, operation: 'revise' },
      mutates: true,
      schema: versioned.extend({ input: z.record(z.string(), z.unknown()) }),
      description:
        'Revise existing private creation drafts using the command input schema. Preserves draft identities and invalidates their old tests and confirmation. After publishing only a Skill, the retained Agent can still be revised: keep published newSkills entries unchanged to reuse their exact revisions, or use a new key for a changed Skill draft. Published content is never overwritten, and omitted published resources remain visible in the result. An uncertain in-flight write must settle before revision. Requires the current version from read.',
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
      display: { provider: command.titleEn ?? command.title, operation: 'test' },
      mutates: true,
      schema: versioned,
      description:
        'Execute the frozen draft examples through the authorized runtime. New dependency Skills are tested before their Agent. This may use model budget; only returned execution evidence proves the result.',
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
      display: { provider: command.titleEn ?? command.title, operation: 'prepare_publication' },
      mutates: true,
      schema: versioned.extend({
        artifactKeys: z.array(z.string().min(1).max(200)).min(1).max(100).optional()
      }),
      description:
        'Prepare a reviewable personal-library publication. Omit artifactKeys for all unpublished artifacts, or supply exact artifact keys from read to review only selected artifacts (for example a Skill while keeping its Agent as a draft). Required unpublished dependencies are included automatically and displayed. Shows a human confirmation card in this conversation. After success, finish the current response and let the user use that card; do not call session.question or create another draft or confirmation. Does not confirm or publish anything; never claim publication before its durable receipt.',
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
      if (result['creation'])
        result['creation'] = creatorModelJob(result['creation'] as CreatorJob);
      if (result['creations'])
        result['creations'] = (result['creations'] as CreatorJob[]).map(creatorModelJob);
      const command = result['command'] as { pin: CreatorPin } | undefined;
      if (command) result['command'] = { ...command, pin: modelPin(command.pin) };
      return creatorModelReceipt(tool.name, result) as Record<string, unknown>;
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
        title: `${tool.display.provider} · ${tool.display.operation}`,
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

export function creatorNativeTools(options: CreatorMcpOptions): NativeAgentToolContribution[] {
  return options.registry.commands().flatMap((command) =>
    creatorMcpTools(options, command.name).map((tool) => ({
      id: tool.name,
      display: tool.display,
      description: tool.description,
      schema: tool.schema,
      sideEffect: tool.mutates ? ('idempotent' as const) : ('none' as const),
      async run(input, run, signal) {
        const principal = run.input.principal;
        const sessionId = run.input.sessionContext?.sessionId;
        if (!principal || principal.subject.kind !== 'user' || !sessionId)
          throw new CreatorError('creator_session_required');
        return tool.run(
          { tenantId: principal.tenantId, userId: principal.subject.id, sessionId },
          input,
          signal,
          run.input.sessionContext?.answeringInputSeq
        );
      }
    }))
  );
}
