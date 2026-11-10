import type { TenantSkillView } from '@keeco/shared/api';
import { describe, expect, it } from 'vitest';
import type { AgentPluginView } from '../../shared/api/agentLifecycle';
import type { PluginDisplayDocument } from '../../shared/pluginPresentation/display';
import { resolveAgentPlugin, resolveAgentSkill } from './agentResourceResolution';
const skill = {
  id: '01a12655-0b9a-743c-8dc8-b9a4bd1befb5',
  key: 'research',
  name: '资料研究',
  description: '核对原始资料。',
  status: 'active'
} as TenantSkillView;
const plugin = {
  installationHandle: 'installed-office',
  packageKey: 'office',
  displayName: '文档工具',
  description: '读写文档'
} as AgentPluginView;
const doc = (source: string) =>
  ({
    product: {
      packageKey: 'office',
      sourceNamespace: source,
      name: '文档工具',
      summary: '读写文档'
    }
  }) as PluginDisplayDocument;
describe('agent resource identities', () => {
  it('resolves canonical skill IDs, activation keys and creator aliases to server-owned detail IDs', () => {
    for (const ref of [skill.id, skill.key!, `skill-${skill.id}`])
      expect(resolveAgentSkill(ref, [skill])).toMatchObject({
        name: '资料研究',
        skillId: skill.id
      });
    expect(resolveAgentSkill('unavailable', [skill])).toBeUndefined();
    expect(resolveAgentSkill(skill.key!, [skill, { ...skill, id: 'second' }])).toBeUndefined();
  });
  it('links installed plugins to their unique market source and rejects ambiguous or incomplete catalogs', () => {
    expect(resolveAgentPlugin('installed-office', [plugin], [doc('enterprise')])).toMatchObject({
      plugin: { packageKey: 'office', sourceNamespace: 'enterprise' }
    });
    expect(
      resolveAgentPlugin('installed-office', [plugin], [doc('enterprise'), doc('community')])
        ?.plugin
    ).toBeUndefined();
    expect(
      resolveAgentPlugin('installed-office', [plugin], [doc('enterprise')], false)?.plugin
    ).toBeUndefined();
    expect(resolveAgentPlugin('missing', [plugin], [doc('enterprise')])).toBeUndefined();
  });
});
