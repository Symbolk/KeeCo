import { describe, expect, it } from 'vitest';
import {
  isMarketAuthoringPath,
  isMarketFocusedSurfacePath,
  isMarketPath,
  marketAgentEditorHref,
  marketAgentEditorPath,
  marketAgentsPath,
  marketModelsPath,
  marketPathForTab,
  marketPluginHref,
  marketPluginsPath,
  marketRootPath,
  marketSkillHref,
  marketSkillsPath,
  marketWorkflowEditorHref,
  marketWorkflowCreateHref,
  marketWorkflowsPath,
  marketplaceTabFromKey,
  marketplaceTabFromPath,
  marketplaceTabs
} from './marketRoutes';

describe('marketRoutes', () => {
  it('maps catalog tabs to stable market paths', () => {
    expect(marketPathForTab('agents')).toBe(marketAgentsPath);
    expect(marketPathForTab('models')).toBe(marketModelsPath);
    expect(marketPathForTab('skills')).toBe(marketSkillsPath);
    expect(marketPathForTab('plugins')).toBe(marketPluginsPath);
    expect(marketPathForTab('workflows')).toBe(marketWorkflowsPath);
    expect(marketplaceTabFromPath(marketRootPath)).toBe('agents');
    expect(marketplaceTabFromPath(marketAgentsPath)).toBe('agents');
    expect(marketplaceTabFromPath(marketAgentEditorPath)).toBe('agents');
    expect(marketplaceTabFromPath(marketModelsPath)).toBe('models');
    expect(marketplaceTabFromPath(marketSkillsPath)).toBe('skills');
    expect(marketplaceTabFromPath(marketPluginsPath)).toBe('plugins');
    expect(marketplaceTabFromPath(marketWorkflowsPath)).toBe('workflows');
    expect(marketplaceTabFromPath('/market/workflow')).toBe('workflows');
    expect(marketplaceTabFromPath('/market/skill')).toBe('skills');
    expect(marketplaceTabFromPath('/market/plugin')).toBe('plugins');
    expect(marketSkillHref('skill-1')).toBe('/market/skill?id=skill-1');
    expect(marketPluginHref('plugin/1')).toBe('/market/plugin?id=plugin%2F1');
    expect(marketPluginHref('same-key', 'partner')).toBe(
      '/market/plugin?id=same-key&sourceId=partner'
    );
    expect(marketPluginHref('standard-skill', 'agent-plugins', 'pkg-v1')).toBe(
      '/market/plugin?id=standard-skill&sourceId=agent-plugins&packageId=pkg-v1'
    );
    expect(marketAgentEditorHref('agent/1')).toBe('/market/agent?id=agent%2F1');
    expect(marketAgentEditorHref()).toBe('/market/agent');
    expect(marketWorkflowEditorHref('wf/01')).toBe('/market/workflow?id=wf%2F01');
    expect(marketWorkflowCreateHref()).toBe('/market/workflows?create=workflow');
    expect(marketplaceTabFromKey('skills')).toBe('skills');
    expect(marketplaceTabFromKey('models')).toBe('models');
    expect(marketplaceTabFromKey('plugins')).toBe('plugins');
    expect(marketplaceTabFromKey('workflows')).toBe('workflows');
    expect(marketplaceTabFromKey('agents')).toBe('agents');
    expect(marketplaceTabFromKey('unknown')).toBe('agents');
  });

  it('shows every catalog tab in the market', () => {
    const keys = marketplaceTabs.map((tab) => tab.key);
    expect(keys).toEqual(['agents', 'models', 'plugins', 'skills', 'genui', 'workflows']);
  });

  it('recognizes the market tree', () => {
    expect(isMarketPath('/market')).toBe(true);
    expect(isMarketPath('/market/agents')).toBe(true);
    expect(isMarketPath('/aaas')).toBe(false);
  });

  it('recognizes only agent and workflow editors as fixed authoring workspaces', () => {
    expect(isMarketAuthoringPath('/market/agent')).toBe(true);
    expect(isMarketAuthoringPath('/market/workflow')).toBe(true);
    expect(isMarketAuthoringPath('/market/agents')).toBe(false);
    expect(isMarketAuthoringPath('/market/workflows')).toBe(false);
    expect(isMarketAuthoringPath('/market/agent-preview')).toBe(false);
  });

  it('hides app chrome on dedicated create, edit, and view surfaces', () => {
    expect(isMarketFocusedSurfacePath('/market/agent')).toBe(true);
    expect(isMarketFocusedSurfacePath('/market/workflow')).toBe(true);
    expect(isMarketFocusedSurfacePath('/market/skill')).toBe(true);
    expect(isMarketFocusedSurfacePath('/market/plugin')).toBe(true);
    expect(isMarketFocusedSurfacePath('/market/agents')).toBe(false);
    expect(isMarketFocusedSurfacePath('/market/workflows')).toBe(false);
    expect(isMarketFocusedSurfacePath('/market/skills')).toBe(false);
    expect(isMarketFocusedSurfacePath('/market/plugins')).toBe(false);
    expect(isMarketFocusedSurfacePath('/market/agent-preview')).toBe(false);
  });
});
