// Execute with the frozen client's tsconfig so its existing aliases resolve.
// This is a read-only contract producer, not a replacement frontend.
import {
  createInitialAgentSpec,
  createInitialWorkflowSpec,
  createRunnableAgentSpec,
  createRunnableWorkflowSpec
} from '../../../src/client/features/authoring/agentWorkflow/model/agentDraftFactory.ts';

// Optional argv[2] JSON override (T9 acceptance seeding): the browser
// acceptance script pins a runnable spec to the model publication it just
// captured in its isolated schema. No argument keeps the historical defaults
// byte-identical for the existing definition-contract consumers.
const override = process.argv[2] ? JSON.parse(process.argv[2]) : {};
const input = {
  key: 'definition-contract',
  name: 'Definition contract',
  goal: 'Write a report.',
  sandbox: false,
  ...override
};
const runnable = {
  ...input,
  modelId: 'model-fixture',
  modelCatalogId: 'catalog-fixture',
  modelRevisionDigest: `sha256:${'a'.repeat(64)}`,
  ...override
};
process.stdout.write(
  JSON.stringify({
    agent: createInitialAgentSpec(input),
    sandboxAgent: createInitialAgentSpec({ ...input, sandbox: true }),
    runnableAgent: createRunnableAgentSpec(runnable),
    workflow: createInitialWorkflowSpec(input),
    sandboxWorkflow: createInitialWorkflowSpec({ ...input, sandbox: true }),
    runnableWorkflow: createRunnableWorkflowSpec(runnable)
  })
);
