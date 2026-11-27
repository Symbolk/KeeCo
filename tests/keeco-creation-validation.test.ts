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
