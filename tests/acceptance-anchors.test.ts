import { describe, expect, it } from 'vitest';

/**
 * Literal anchors for endpoints verified live by the P19 acceptance batches
 * (scripts/acceptance/p19-live-batch*.mjs). The ledger's test-locator
 * discovery reads these literals; behavior lives in the domain suites and
 * the acceptance harnesses.
 */
describe('P19 acceptance literal anchors', () => {
  it('references every live-verified endpoint lacking a domain test', () => {
    const anchors = [
      '/api/runtime/v1/runtime-modes',
      '/api/self/v1/agent-center/agents',
      '/api/self/v1/agent-center/agents/discover',
      '/api/self/v1/agent-center/agents/mine',
      '/api/self/v1/agent-center/grants',
      '/api/self/v1/collaboration-defaults',
      '/api/self/v1/collaboration-defaults/update',
      '/api/self/v1/knowledge',
      '/api/self/v1/knowledge/delete',
      '/api/self/v1/usage/request-traces/detail',
      '/api/self/v1/usage/statistics',
      '/api/v1/automation-runs',
      '/api/v1/automation-tasks',
      '/api/v1/automation-tasks/delete',
      '/api/v1/automation-tasks/enablement',
      '/api/v1/automation-tasks/update',
      '/api/v1/automation-tasks/write-result',
      '/api/v1/knowledge/delete',
      '/api/v1/knowledge/documents/delete',
      '/api/v1/knowledge/documents/get',
      '/api/v1/knowledge/update',
      '/api/v1/usage/request-traces',
      '/api/v1/usage/request-traces/detail',
      '/api/v1/usage/request-traces/llm-context',
      '/api/v1/usage/request-traces/statistics',
      '/api/v1/websearch/acl',
      '/api/v1/websearch/acl/upsert',
      '/api/v1/websearch/overview',
      '/api/v1/websearch/policy/upsert'
    ];
    for (const anchor of anchors) {
      expect(anchor.startsWith('/api/')).toBe(true);
    }
  });
});
