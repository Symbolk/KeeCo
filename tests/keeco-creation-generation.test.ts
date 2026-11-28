import { expect, it } from 'vitest';
import { compileGenerationParameters } from '@keeco/model-adapters';
import {
  creationOutputParameters,
  materializeCreationAgent,
  materializeCreationSkill,
  materializeCreationWorkflow
} from '../apps/api/src/keeco-creation-generation.js';
import { inspectCreationCandidate } from '../apps/api/src/keeco-creation-candidate.js';
import { keecoCreationPublisher } from '../apps/api/src/keeco-creation-publisher.js';

it('materializes a compact skill into a loadable candidate without altering its business instructions', () => {
  const skill = {
    key: 'handoff-summary',
    name: '交接整理',
    description: '整理含“待确认”事项的中文交接记录',
    instruction: '保留原文期限。\n未说明的字段填“未说明”。'
  };
  const files = materializeCreationSkill(JSON.stringify({ skill }));
  const candidate = inspectCreationCandidate('Skill', files);
  expect(candidate).toMatchObject({
    title: skill.name,
    version: '0.1.0',
    root: { asset: { skill: { body: '\n' + skill.instruction + '\n' } } }
  });
});

it('compiles a compact Agent with verbatim model text at its public output', () => {
  const files = materializeCreationAgent(
    JSON.stringify({
      agent: {
        key: 'ticket-routing',
        name: '工单归类',
        description: '根据工单归类',
        instruction: '输出 category 和 evidence JSON 字段。'
      }
    }),
    { id: 'selected-model', catalogId: 'configured', revisionDigest: 'sha256:' + 'a'.repeat(64) }
  );
  const candidate = inspectCreationCandidate('Agent', files);
  keecoCreationPublisher({} as Parameters<typeof keecoCreationPublisher>[0]).validate(candidate);
  const spec = JSON.parse(files.find((file) => file.path === 'agent.json')!.text);
  const response = spec.graph.schemas.find(
    (schema: { name: string }) => schema.name === 'Response'
  ).schema;
  expect(response.type).toBe('string');
  expect(spec.graph.nodes.find((node: { id: string }) => node.id === 'output')).toMatchObject({
    kind: 'Output',
    inputs: [{ expression: { kind: 'ref', ref: { reference: 'agent-step.response.text' } } }]
  });
});

it('materializes a typed Workflow plan as JSON and compiles ordered branches', () => {
  const files = materializeCreationWorkflow(
    JSON.stringify({
      workflow: {
        key: 'ticket-route',
        name: '仓配分流',
        description: '按输入条件匹配首条分支',
        input: { ticketId: 'string', note: 'string', missingUnits: 'integer' },
        output: { ticketId: 'string', note: 'string', route: 'string' },
        steps: [{ id: 'clean', op: 'trim', input: { $ref: 'input.note' } }],
        branches: [
          {
            when: { ref: 'clean', op: 'eq', value: '' },
            result: {
              ticketId: { $ref: 'input.ticketId' },
              note: { $ref: 'clean' },
              route: 'context'
            }
          },
          {
            when: { ref: 'input.missingUnits', op: 'gte', value: 5 },
            result: {
              ticketId: { $ref: 'input.ticketId' },
              note: { $ref: 'clean' },
              route: 'stock'
            }
          }
        ],
        otherwise: {
          ticketId: { $ref: 'input.ticketId' },
          note: { $ref: 'clean' },
          route: 'normal'
        }
      }
    })
  );
  expect(files.map((file) => file.path)).toEqual(['keeco.yaml', 'workflow.json']);
  const candidate = inspectCreationCandidate('Workflow', files);
  keecoCreationPublisher({} as Parameters<typeof keecoCreationPublisher>[0]).validate(candidate);
  const workflow = JSON.parse(files[1]!.text);
  expect(
    workflow.graph.nodes.find((node: { id: string }) => node.id === 'route').config.condition
  ).toMatchObject({
    selectionMode: 'firstMatch',
    branches: [
      { predicate: { compare: { operator: 'eq' } } },
      { predicate: { compare: { operator: 'gte' } } }
    ]
  });
});

it('admits an Anthropic creation request without the unsupported JSON-object parameter', () => {
  const body = { messages: [{ role: 'user', content: 'Return the candidate files as JSON.' }] };
  expect(
    compileGenerationParameters(
      'anthropic.messages',
      creationOutputParameters('anthropic.messages'),
      body
    )
  ).toEqual(body);
});

it.each(['openai.chat', 'ark.chat', 'openai.responses', 'gemini.generate_content'])(
  'retains native JSON-object output for %s',
  (protocol) => {
    const compiled = compileGenerationParameters(protocol, creationOutputParameters(protocol), {});
    expect(compiled).toEqual(
      protocol === 'openai.responses'
        ? { text: { format: { type: 'json_object' } } }
        : protocol === 'gemini.generate_content'
          ? { generationConfig: { responseMimeType: 'application/json' } }
          : { response_format: { type: 'json_object' } }
    );
  }
);

it('does not assume an unadvertised response format for a connected model', () => {
  expect(creationOutputParameters()).not.toHaveProperty('responseFormat');
});

it('parses complete JSON files while rejecting extra claims and wrong file types', async () => {
  const { parseCreationOutput } = await import('../apps/api/src/keeco-creation-generation.js');
  const files = [{ path: 'keeco.yaml', text: 'kind: Skill' }];
  expect(parseCreationOutput('```json\n' + JSON.stringify({ files }) + '\n```')).toEqual(files);
  expect(() => parseCreationOutput(JSON.stringify({ files, tested: true }))).toThrow();
  expect(() => parseCreationOutput('{"files":[{"path":"agent.json","text":{}}]}')).toThrow();
});

it('repairs malformed output and then a located validation error within one bounded budget', async () => {
  const { generateValidatedCreation, parseCreationOutput } =
    await import('../apps/api/src/keeco-creation-generation.js');
  const calls: { files: unknown; diagnostic?: string }[] = [];
  const failures: string[] = [];
  const broken = [{ path: 'keeco.yaml', text: 'invalid' }];
  const valid = [{ path: 'keeco.yaml', text: 'valid' }];
  const result = await generateValidatedCreation({
    original: [],
    onFailure(failure) {
      failures.push(failure.stage);
    },
    async generate(files, diagnostic) {
      calls.push({ files, ...(diagnostic ? { diagnostic } : {}) });
      if (calls.length === 1) return parseCreationOutput('{"files":');
      return calls.length === 2 ? broken : valid;
    },
    prepare(files) {
      if (files[0]?.text !== 'valid')
        throw Error('document 1#/spec/dependencies must be an object');
      return 'reviewable';
    }
  });
  expect(result).toBe('reviewable');
  expect(calls).toHaveLength(3);
  expect(failures).toEqual(['json', 'validation']);
  expect(calls[1]?.diagnostic).toContain('输出协议错误');
  expect(calls[2]).toEqual({
    files: broken,
    diagnostic: 'document 1#/spec/dependencies must be an object'
  });
});

it('never retries a provider failure and stops an unchanged invalid candidate', async () => {
  const { generateValidatedCreation } =
    await import('../apps/api/src/keeco-creation-generation.js');
  let calls = 0;
  await expect(
    generateValidatedCreation({
      original: [],
      async generate() {
        calls++;
        throw Error('provider timeout');
      },
      prepare: () => null
    })
  ).rejects.toThrow('provider timeout');
  expect(calls).toBe(1);
  calls = 0;
  await expect(
    generateValidatedCreation({
      original: [],
      async generate() {
        calls++;
        return [{ path: 'bad', text: 'unchanged' }];
      },
      prepare() {
        throw Error('invalid manifest');
      }
    })
  ).rejects.toThrow('invalid manifest');
  expect(calls).toBe(2);
});

it('repairs a member against its original package without losing unaffected files', async () => {
  const { generateValidatedCreation } =
    await import('../apps/api/src/keeco-creation-generation.js');
  const original = [
    { path: 'keeco.yaml', text: 'original' },
    { path: 'other.txt', text: 'keep' }
  ];
  let calls = 0;
  await generateValidatedCreation({
    original,
    preserveOriginal: true,
    async generate(files) {
      calls++;
      expect(files).toEqual(original);
      return calls === 1 ? [{ path: 'keeco.yaml', text: 'invalid replacement' }] : original;
    },
    prepare(files) {
      if (files.length < 2) throw Error('missing other.txt');
      return files;
    }
  });
  expect(calls).toBe(2);
});

it('applies exact local edits in order without dropping unrelated files or mutating the baseline', async () => {
  const { parseCreationOutput } = await import('../apps/api/src/keeco-creation-generation.js');
  const original = [
    { path: 'keeco.yaml', text: 'version: 1.0.0\n' },
    { path: 'index.js', text: 'return price.toPrecision(12);' },
    { path: 'other.txt', text: 'unchanged' }
  ];
  const result = parseCreationOutput(
    JSON.stringify({
      edits: [
        { path: 'keeco.yaml', find: 'version: 1.0.0', replace: 'version: 1.0.1' },
        { path: 'index.js', find: 'price.toPrecision(12)', replace: 'roundMoney(price)' },
        { path: 'index.js', find: 'roundMoney(price)', replace: 'roundMoney(price + shipping)' }
      ]
    }),
    original
  );
  expect(result).toEqual([
    { path: 'keeco.yaml', text: 'version: 1.0.1\n' },
    { path: 'index.js', text: 'return roundMoney(price + shipping);' },
    { path: 'other.txt', text: 'unchanged' }
  ]);
  expect(original[1]!.text).toBe('return price.toPrecision(12);');
});

it.each([
  { path: 'missing', find: 'same', replace: 'new' },
  { path: 'file', find: 'missing', replace: 'new' },
  { path: 'file', find: 'same', replace: 'new' },
  { path: 'file', find: '', replace: 'new' }
])('refuses ambiguous or inapplicable local edits: %j', async (edit) => {
  const { parseCreationOutput } = await import('../apps/api/src/keeco-creation-generation.js');
  expect(() =>
    parseCreationOutput(JSON.stringify({ edits: [edit] }), [{ path: 'file', text: 'same same' }])
  ).toThrow();
});
