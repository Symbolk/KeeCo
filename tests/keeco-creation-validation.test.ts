import { expect, it } from 'vitest';
import { creatorAgentSpec } from '@keeco/agent-creator';
import { newEntityId } from '@keeco/ids';
import {
  inspectCreationCandidate,
  nativeCreationFiles
} from '../apps/api/src/keeco-creation-candidate.js';
import { keecoCreationPublisher } from '../apps/api/src/keeco-creation-publisher.js';

const publisher = keecoCreationPublisher({} as Parameters<typeof keecoCreationPublisher>[0]);

function candidate(pinned: boolean, packaged: boolean) {
  const files = nativeCreationFiles({
    kind: 'Agent',
    id: 'fixture',
    key: 'review-agent',
    name: 'Review agent',
    version: '1.0.0',
    definition: creatorAgentSpec({
      key: 'review-agent',
      content: {
        name: 'Review agent',
        description: '',
        instruction: 'Answer the question.',
        existingSkillIds: [],
        pluginSelections: [],
        sandbox: false
      },
      resources: {
        ...(pinned
          ? {
              model: {
                id: newEntityId(),
                catalogId: newEntityId(),
                revisionDigest: 'sha256:' + 'a'.repeat(64)
              }
            }
          : {}),
        skills: [],
        plugins: []
      },
      newSkills: []
    })
  });
  if (packaged)
    files[0]!.text =
      'apiVersion: keeco.dev/v1alpha1\nkind: Plugin\nmetadata:\n  name: review-package\n  version: 1.0.0\nspec:\n  contains:\n    agents: [review-agent]\n---\n' +
      files[0]!.text.replace('  version: 1.0.0\n', '');
  return inspectCreationCandidate(packaged ? 'Plugin' : 'Agent', files);
}

it.each([false, true])('rejects an unresolved model before review (packaged: %s)', (packaged) => {
  expect(() => publisher.validate(candidate(false, packaged))).toThrow(/model-unselected/);
});

it.each([false, true])('accepts a statically valid pinned graph (packaged: %s)', (packaged) => {
  expect(() => publisher.validate(candidate(true, packaged))).not.toThrow();
});

it('uses compilable workflow and importable plugin examples as generation context', async () => {
  const { creationWorkflowExample, creationPluginExample } =
    await import('../apps/api/src/keeco-creation-templates.js');
  const workflow = inspectCreationCandidate(
    'Workflow',
    nativeCreationFiles({
      kind: 'Workflow',
      id: 'fixture',
      key: 'text-workflow',
      name: '文本整理',
      version: '1.0.0',
      definition: creationWorkflowExample()
    })
  );
  expect(() => publisher.validate(workflow)).not.toThrow();
  const plugin = inspectCreationCandidate('Plugin', creationPluginExample());
  expect(() => publisher.validate(plugin)).not.toThrow();
  expect(plugin.operations).toEqual(['text.trim']);
  expect(plugin.permissions).toEqual([]);
});

it('uses the Cordis output dialect when checking a candidate tool operation', async () => {
  const { creationPluginExample } = await import('../apps/api/src/keeco-creation-templates.js');
  const plugin = (section: 'input' | 'output') =>
    inspectCreationCandidate(
      'Plugin',
      creationPluginExample().map((file) =>
        file.path === 'keeco.yaml'
          ? {
              ...file,
              text: file.text.replace(
                `      ${section}:\n        type: object\n        properties:\n          text:\n            type: string\n`,
                `      ${section}:\n        type: object\n        properties:\n          text:\n            type: string\n            minLength: 1\n`
              )
            }
          : file
      )
    );
  expect(() => publisher.validate(plugin('input'))).not.toThrow();
  expect(() => publisher.validate(plugin('output'))).toThrow(
    /text\.trim 的 output：.*properties\.text\.minLength/
  );
});

it.each([false, true])(
  'rejects workflow data references that cannot execute before review (packaged: %s)',
  async (packaged) => {
    const { creationWorkflowExample } = await import('../apps/api/src/keeco-creation-templates.js');
    const spec = creationWorkflowExample();
    const text = spec.graph.nodes.find((node) => node.kind === 'Text')!;
    if (text.kind !== 'Text') throw Error('missing text node');
    text.config.text.input = { kind: 'ref', ref: { reference: 'missing.value' } };
    const files = nativeCreationFiles({
      kind: 'Workflow',
      id: 'fixture',
      key: 'broken',
      name: '文本整理',
      version: '1.0.0',
      definition: spec
    });
    if (packaged)
      files[0]!.text =
        'apiVersion: keeco.dev/v1alpha1\nkind: Plugin\nmetadata:\n  name: workflow-package\n  version: 1.0.0\nspec:\n  contains:\n    workflows: [broken]\n---\n' +
        files[0]!.text.replace('  version: 1.0.0\n', '');
    expect(() =>
      publisher.validate(inspectCreationCandidate(packaged ? 'Plugin' : 'Workflow', files))
    ).toThrow(/missing/);
  }
);
