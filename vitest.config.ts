import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  resolve: {
    // Cross-layer contract tests import pure helpers through the same component
    // alias used by the Office browser entry; no browser is started here.
    alias: [
      {
        find: /^@keeco\/components\/(.+)$/,
        replacement: `${fileURLToPath(new URL('./src/client/components/', import.meta.url))}$1`
      }
    ]
  },
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/helpers/office-node-platform.ts'],
    exclude: ['tests/e2e/**'],
    testTimeout: 15000,
    // Test files share one integration database (when .local/test-database.yaml
    // exists); parallel files would TRUNCATE each other's mid-flight rows.
    fileParallelism: false
  }
});
