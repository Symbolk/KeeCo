import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/e2e/**'],
    testTimeout: 15000,
    // Test files share one integration database (when .local/test-database.yaml
    // exists); parallel files would TRUNCATE each other's mid-flight rows.
    fileParallelism: false
  }
});
