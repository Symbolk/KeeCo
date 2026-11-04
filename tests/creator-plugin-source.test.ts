import { expect, it } from 'vitest';
import { creatorAgentSpec } from '@keeco/agent-creator';
import { newEntityId } from '@keeco/ids';

// Pure authored-spec metadata; no model, executor, or substituted response.
it('keeps the creator selected installed component in its authored specification', () => {
  const installationHandle = newEntityId();
  const revisionDigest = `sha256:${'a'.repeat(64)}`;
  const spec = creatorAgentSpec({
    key: 'source-selection',
    content: {
      name: 'Source selection',
      description: '',
      instruction: 'Use the selected plugin.',
      sandbox: false,
      existingSkillIds: [],
      pluginSelections: []
    },
    resources: {
      skills: [],
      plugins: [
        {
          bindingId: 'files',
          dependencyId: 'files-plugin',
          revisionDigest,
          operations: ['read'],
          selection: {
            bindingId: 'files',
            package: {
              installationHandle,
              componentKey: 'files',
              projectionDigest: revisionDigest,
              definitionRevisionDigest: revisionDigest
            }
          }
        }
      ]
    },
    newSkills: []
  });
  expect(spec.pluginBindings).toEqual([
    {
      id: 'files',
      pluginDependencyId: 'files-plugin',
      operations: ['read'],
      packageSource: { installationHandle, componentKey: 'files' }
    }
  ]);
});
