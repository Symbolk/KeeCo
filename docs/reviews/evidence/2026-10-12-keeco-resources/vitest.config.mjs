import { sourceAliases } from './source-aliases.mjs';
export default {
  resolve: { alias: sourceAliases() },
  test: {
    include: [
      'tests/storage-pool-error-boundary.test.ts',
      'tests/cordis-composition-revisions.test.ts',
      'tests/plugin-owner-release.test.ts',
      'tests/session-event-routes.test.ts',
      'tests/agent-runtime-dispatch-concurrency.test.ts',
      'tests/dsh-p06-f07-lease-and-cleanup.test.ts',
      'tests/artifact-byte-reader.test.ts'
    ],
    // Only memory/local tests: explicitly exclude optional PostgreSQL contracts.
    testNamePattern: /^(?!.*PostgreSQL)/,
    fileParallelism: false,
    testTimeout: 15000
  }
};
