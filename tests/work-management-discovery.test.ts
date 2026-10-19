import { describe, expect, it } from 'vitest';
import { NativeAgentTools } from '@keeco/execution-plane';
import { workManagementSpecs } from '@keeco/plugins/builtin/work-management';
import { InMemoryRunStore } from '@keeco/agent-runtime';
import { searchToolCatalog } from '@keeco/plugins/builtin/sessions';

describe('project/session discovery from everyday requests', () => {
  const native = new NativeAgentTools({ store: new InMemoryRunStore() });
  const catalog = native.capabilities.map((id) => native.describeCapability(id)!);
  it.each([
    ['我在哪个项目的哪个会话', 'session.current'],
    ['之前的讨论在哪里', 'session.search'],
    ['昨天那个任务做到哪里了', 'session.status'],
    ['新建一个项目', 'project.create'],
    ['把会话移到项目', 'session.project.assign']
  ])('finds the relevant operation for %s', (query, operation) => {
    expect(searchToolCatalog(catalog, { query, limit: 5 }).loadedTools).toContain(operation);
  });
  it('registers every operation and keeps identity outside model arguments', () => {
    for (const spec of workManagementSpecs) {
      expect(native.capabilities).toContain(spec.id);
      expect(catalog.find((tool) => tool.id === spec.id)?.description).toContain(spec.guidance);
      expect(spec.schema.safeParse({ accountId: 'spoofed', tenantId: 'spoofed' }).success).toBe(
        false
      );
    }
  });
});
