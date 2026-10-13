// All PG suites below create/drop private schemas in .local/test-database.yaml.
// API suites additionally own temporary attachments, cookies and local upstreams.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const directory = resolve('docs/reviews/evidence/2026-10-13-resource-remediation-continuation');
mkdirSync(directory, { recursive: true });
const run = (args) => {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit', cwd: resolve('.') });
  if (result.status !== 0) process.exit(result.status ?? 1);
};
run([
  'node_modules/typescript/bin/tsc',
  '-b',
  'packages/artifacts',
  'packages/execution-plane',
  'apps/api',
  'apps/cli'
]);
run([
  'node_modules/vitest/vitest.mjs',
  'run',
  'tests/v39-v59-tools-pipeline-agent-lifecycle.test.ts',
  'tests/fair-scheduler-isolated.test.ts',
  'tests/session-checkpoint-regressions.test.ts',
  'tests/session-checkpoint-isolated.pg.test.ts',
  'tests/resource-api-tick-isolated.pg.test.ts',
  'tests/resource-storage-contracts.test.ts',
  'tests/sqlite-owner-recovery.test.ts',
  'tests/sqlite-session-persistence.test.ts',
  'tests/plugin-process-isolation.test.ts',
  'tests/persistent-mount-limits.test.ts',
  'tests/resource-cleanup-regressions.test.ts',
  'tests/plugin-owner-release.test.ts',
  'tests/provider-budget-regressions.test.ts',
  'tests/resource-maintenance-regressions.test.ts',
  'tests/artifact-publication-regressions.test.ts',
  'tests/cordis-lifecycle-regressions.test.ts',
  'tests/trace-scheduler-isolated.test.ts',
  'tests/traces-archive-pg.test.ts',
  'tests/model-native-api-isolated.pg.test.ts',
  'tests/unified-session-admission.pg.test.ts',
  'tests/cordis-composition-revisions.test.ts',
  'tests/session-context-projection.test.ts',
  'tests/session-event-routes.test.ts',
  'tests/unified-session-admission.test.ts',
  'tests/agent-runtime-dispatch-concurrency.test.ts',
  'tests/dsh-p06-f07-lease-and-cleanup.test.ts',
  'tests/opensandbox-target.test.ts',
  'tests/p12-tpm-quota.test.ts',
  'tests/artifacts.test.ts',
  'tests/artifact-byte-reader.test.ts',
  'tests/dsh-f01-session-persistence.pg.test.ts',
  '--reporter=default',
  '--reporter=json',
  `--outputFile=${directory}/tests.json`
]);
// The S3 protocol fixture is local; live operator storage is excluded explicitly.
run([
  'node_modules/vitest/vitest.mjs',
  'run',
  'tests/artifacts-s3-blob.test.ts',
  '--testNamePattern=^(?!.*live)',
  '--reporter=default',
  '--reporter=json',
  `--outputFile=${directory}/s3-protocol.json`
]);
