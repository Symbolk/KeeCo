import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const resolve = {
  // Cross-layer contract tests reuse pure browser helpers without starting a browser.
  alias: [
    {
      find: /^@keeco\/components\/(.+)$/,
      replacement: `${fileURLToPath(new URL('./src/client/components/', import.meta.url))}$1`
    },
    {
      find: /^@keeco\/shared\/(.+)$/,
      replacement: `${fileURLToPath(new URL('./src/client/shared/', import.meta.url))}$1`
    }
  ]
};

// Files that boot a full personal-local host (startPersonalLocal), a real
// Playwright/Electron browser, or a Vite client build. They serialize on
// machine resources rather than shared state: everything else in tests/ is
// self-isolated (private PG schema via boundedTestDatabase/accountWorld,
// mkdtemp roots, listen(0) ports) and safe to run in parallel.
// Append by name when a new full-stack suite lands; do NOT widen to globs.
const SERIAL_FILES = [
  // Real Docker workspaces and CLI hosts contend on the shared build and container runtime.
  'tests/project-repositories.pg.test.ts',
  'tests/project-workspace.pg.test.ts',
  'tests/published-worker-cli.pg.test.ts',
  'tests/published-api.pg.test.ts',
  // Full API composition imports each account's shipped plugin assets before use.
  'tests/api-artifacts.test.ts',
  'tests/api-authz.test.ts',
  'tests/document-host-membership.pg.test.ts',
  'tests/connections-legacy-migration-api.pg.test.ts',
  'tests/interaction/node-device-block-linkage.pg.test.ts',
  'tests/model-selection-execution.pg.test.ts',
  // startPersonalLocal hosts
  'tests/appweave-installation.test.ts',
  'tests/automation-project-writes.test.ts',
  'tests/account-device-connection.pg.test.ts',
  'tests/agenda-application-declarations.test.ts',
  'tests/app-store-memory-maintenance-root.sqlite.test.ts',
  'tests/app-store-office-maintenance-root.sqlite.test.ts',
  'tests/app-store-usage-navigation.sqlite.test.ts',
  'tests/application-permission-dependencies.sqlite.test.ts',
  'tests/coding-skills-harness.test.ts',
  'tests/companion-continuation.test.ts',
  'tests/companion-delegation.test.ts',
  'tests/companion-execution.test.ts',
  'tests/companion-settings-composition.test.ts',
  'tests/creator-connected-model.test.ts',
  'tests/local-authoring-plugin-lifecycle.test.ts',
  'tests/data-plugin-chat.test.ts',
  'tests/documents-native-declarations.test.ts',
  'tests/documents-native-model-consumption.test.ts',
  'tests/document-collaboration.sqlite.test.ts',
  'tests/files-application-declarations.test.ts',
  'tests/files-native-input-fence.test.ts',
  'tests/files-native-model-dispatch.test.ts',
  'tests/files-native-media-policy.test.ts',
  'tests/meeting-audio-boundaries.test.ts',
  'tests/meeting-skills-harness.test.ts',
  'tests/meeting-native-declarations.test.ts',
  'tests/meeting-model-context.test.ts',
  'tests/meeting-quality-acceptance.test.ts',
  'tests/meeting-research-native.test.ts',
  'tests/native-git-workbench.test.ts',
  'tests/notifications-application-declarations.test.ts',
  'tests/peer-connectivity-cloud.pg.test.ts',
  'tests/peer-delegation-complete-native.test.ts',
  'tests/peer-delegation-native.test.ts',
  'tests/peer-files-native.test.ts',
  'tests/peer-files.test.ts',
  'tests/peer-relay-cloud.pg.test.ts',
  'tests/peer-run-continuation-native.test.ts',
  'tests/peer-sessions-native.test.ts',
  'tests/peer-sync-native.test.ts',
  'tests/project-appearance.test.ts',
  'tests/project-environment-owner.test.ts',
  'tests/project-file-tools-tree.test.ts',
  'tests/project-git-conflict-api.test.ts',
  'tests/project-git-index-api.test.ts',
  'tests/project-session-pages.test.ts',
  'tests/project-tree-api.test.ts',
  'tests/remote-account-claim.test.ts',
  'tests/repository-clones.test.ts',
  'tests/repository-push-host.test.ts',
  'tests/speech-model-enterprise.pg.test.ts',
  'tests/todos-application-declarations.test.ts',
  'tests/whiteboard-material-boundaries.test.ts',
  'tests/whiteboard-native-declarations.test.ts',
  'tests/whiteboard-native-model-consumption.test.ts',
  'tests/whiteboard-publication-lifecycle.test.ts',
  'tests/zz-sse-diag.test.ts',
  // local/isolated suite names that overlap the host-boot set
  'tests/**/*local*.test.ts',
  'tests/**/*isolated*.test.ts',
  'tests/**/*sandbox*.test.ts',
  'tests/**/*desktop*.test.ts',
  'tests/**/*electron*.test.ts',
  // real browser automation
  'tests/office-ppt-text-browser.test.ts',
  'tests/**/*real*.test.ts',
  'tests/peer-sessions-cloud-ui.pg.test.ts',
  'tests/session-meetings.pg.test.ts',
  'tests/local-agent-plugin-mixed.test.ts'
];

export default defineConfig({
  resolve,
  test: {
    // Private-schema integration files each migrate the full database. Bound
    // concurrent workers so the full check does not exhaust PostgreSQL locks
    // or starve the repository-wide discovery checks on high-core hosts.
    maxWorkers: process.env.KEECO_TEST_SERIAL === '1' ? 1 : 4,
    // Two lanes keep `npm test` honest about parallelism:
    // - `unit`: self-isolated files, run in parallel (the default lane).
    // - `serial`: full-host boots and browser automation, single-file.
    // KEECO_TEST_SERIAL=1 collapses everything into one serial lane for
    // bisecting flakes the old all-serial behavior would catch.
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['tests/**/*.test.ts'],
          exclude: ['tests/e2e/**', ...SERIAL_FILES],
          setupFiles: ['tests/helpers/office-node-platform.ts'],
          testTimeout: 15000
        }
      },
      {
        extends: true,
        test: {
          name: 'serial',
          include: SERIAL_FILES,
          exclude: ['tests/e2e/**'],
          setupFiles: ['tests/helpers/office-node-platform.ts'],
          // A full host can spend over 15s migrating and mounting plugins before its first request.
          testTimeout: 60_000,
          // Teardown waits for every real host and its storage handles before removing its root.
          hookTimeout: 60_000,
          fileParallelism: false
        }
      }
    ]
  }
});
