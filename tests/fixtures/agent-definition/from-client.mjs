// Execute with the frozen client's tsconfig so its existing aliases resolve.
// This is a read-only contract producer, not a replacement frontend.
import {
  createInitialAgentSpec,
  createInitialWorkflowSpec,
  createRunnableAssistantSpec,
  createRunnableWorkflowSpec
} from '../../../src/client/shared/authoring/agentWorkflow/model/agentDraftFactory.ts';

const input = {
  key: 'definition-contract',
  name: 'Definition contract',
  goal: 'Write a report.',
  sandbox: false
};
const runnable = {
  ...input,
  modelId: 'model-fixture',
  modelCatalogId: 'catalog-fixture',
  modelRevisionDigest: `sha256:${'a'.repeat(64)}`
};
process.stdout.write(
  JSON.stringify({
    agent: createInitialAgentSpec(input),
    sandboxAgent: createInitialAgentSpec({ ...input, sandbox: true }),
    runnableAgent: createRunnableAssistantSpec(runnable),
    workflow: createInitialWorkflowSpec(input),
    sandboxWorkflow: createInitialWorkflowSpec({ ...input, sandbox: true }),
    runnableWorkflow: createRunnableWorkflowSpec(runnable)
  })
);
