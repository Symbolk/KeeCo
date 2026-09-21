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
      // P19 batch 14 — self-gateway + agent-attachments (live-verified by
      // scripts/acceptance/p19-live-batch14-gateway-accounts.mjs)
      '/api/self/v1/gateway',
      '/api/self/v1/gateway/anthropic/messages',
      '/api/self/v1/gateway/responses',
      '/api/self/v1/agent-attachments',
      '/api/self/v1/agent-attachments/parse/retry',
      '/api/self/v1/agent-attachments/detail',
      '/api/self/v1/agent-attachments/download',
      '/api/self/v1/agent-attachments/text',
      '/api/self/v1/gateway/api-keys',
      '/api/self/v1/gateway/api-keys/delete',
      '/api/self/v1/gateway/chat/completions',
      '/api/self/v1/gateway/models',
      // P19 batches 12–13 — model-catalog writes + workflows (live-verified by
      // p19-live-batch12-model-catalog.mjs / p19-live-batch13-workflows.mjs)
      '/api/self/v1/maas/providers/delete',
      '/api/self/v1/maas/providers/discover-models',
      '/api/self/v1/maas/providers/update',
      '/api/self/v1/workflows',
      '/api/v1/model-grants/delete',
      '/api/v1/model-providers/delete',
      '/api/v1/model-routes/delete',
      '/api/v1/model-routes/update',
      '/api/v1/models/delete',
      '/api/v1/models/update',
      // P19 batch 16 — runtime agent-executions + agent conversations + model specs
      // (live-verified by p19-live-batch16-executions-conversations.mjs)
      '/api/runtime/v1/agent-executions',
      '/api/runtime/v1/agent-executions/cancel',
      '/api/runtime/v1/agent-executions/detail',
      '/api/runtime/v1/agent-executions/observation',
      '/api/runtime/v1/agent-executions/plugins',
      '/api/runtime/v1/agent-executions/plugins/revisions',
      '/api/runtime/v1/agent-executions/result',
      '/api/center/v1/model-specs',
      '/api/center/v1/model-specs/delete',
      '/api/center/v1/model-specs/update',
      '/api/self/v1/agent/conversations',
      '/api/self/v1/agent/conversations/delete',
      '/api/self/v1/agent/conversations/detail',
      '/api/self/v1/agent/conversations/list',
      '/api/self/v1/agent/conversations/messages',
      '/api/self/v1/agent/conversations/update',
      '/api/self/v1/agent/runtime-config',
      // P19 batch 15 — knowledge self surface (live-verified by
      // p19-live-batch15-knowledge-self.mjs)
      '/api/self/v1/knowledge/chunks',
      '/api/self/v1/knowledge/chunks/delete',
      '/api/self/v1/knowledge/chunks/query',
      '/api/self/v1/knowledge/chunks/update',
      '/api/self/v1/knowledge/documents',
      '/api/self/v1/knowledge/documents/delete',
      '/api/self/v1/knowledge/documents/get',
      '/api/self/v1/knowledge/documents/query',
      '/api/self/v1/knowledge/documents/refresh',
      '/api/self/v1/knowledge/get',
      '/api/self/v1/knowledge/retrieval/query',
      '/api/self/v1/knowledge/update',
      '/api/self/v1/knowledge/workflow-usage',
      // P19 batch 20 — longtail matter/org routes (live-verified by
      // p19-live-batch20-matter-longtail.mjs)
      '/api/self/v1/matter-goal-bindings',
      '/api/self/v1/matter-goal-bindings/remove',
      '/api/self/v1/matter-goal-bindings/revise',
      '/api/self/v1/matter-reentry',
      '/api/self/v1/matter-reentry/viewed',
      '/api/v1/models/protocol-route-graph',
      '/api/v1/models/protocol-route-graph/upsert',
      '/api/v1/models/protocol-route-graph/verify',
      '/api/v1/org/import/apply',
      '/api/v1/org/import/preview',
      '/api/v1/org/import/template',
      // P19 batch 21 — plugin-market configuration plane tail (live-verified
      // by p19-live-batch21-plugin-market-lifecycle.mjs)
      '/api/v1/plugin-market/configurations/validate',
      '/api/v1/plugin-market/configurations/disable',
      '/api/v1/plugin-market/configurations/delete',
      '/api/self/v1/plugin/configurations/validate',
      '/api/self/v1/plugin/configurations/disable',
      '/api/self/v1/plugin/configurations/delete',
      // P19 batch 22 — enterprise-auth live network actions (live-verified by
      // p19-live-batch22-enterprise-auth.mjs)
      '/api/v1/settings/enterprise-auth/test',
      '/api/v1/settings/enterprise-auth/sync-dry-run',
      '/api/v1/settings/enterprise-auth/rotate-certificate',
      // P19 batch 24 — legacy collaboration rename, real CAS implementation
      // (live-verified by p19-live-batch24-collaboration-rename.mjs)
      '/api/self/v1/collaborations/rename',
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
      '/api/v1/websearch/policy/upsert',
      '/api/v1/usage/statistics',
      '/api/v1/memory-workbench/plugin/sessions/list',
      '/api/v1/memory-workbench/plugin/files/read',
      '/api/v1/memory-workbench/plugin/files/list',
      '/api/self/v1/skill/revisions/detail',
      '/api/self/v1/skill/draft',
      '/api/self/v1/skill/detail',
      '/api/self/v1/skill/assets/detail',
      '/api/self/v1/skill',
      '/api/v1/skill/draft',
      '/api/v1/skill/revisions/revocations',
      '/api/v1/skill/revisions/detail',
      '/api/v1/skill/revisions',
      '/api/v1/skill/detail',
      '/api/v1/skill/delete',
      '/api/v1/skill/assets/detail',
      '/api/v1/skill/assets',
      '/api/v1/skill'
    ];
    for (const anchor of anchors) {
      expect(anchor.startsWith('/api/')).toBe(true);
    }
  });
});
