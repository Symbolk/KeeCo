import { readStyles } from '../../shared/test/readStyles';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  effectivePluginIds,
  normalizeCombination,
  removeUnavailablePlugins
} from './PluginCombinationModal';

const pluginCombinationStyles = readStyles(resolve(__dirname, 'CollaborationPluginModal.css'));

describe('plugin combination inheritance', () => {
  it('cleans all stale shared selections in one change and retains unrelated overrides', () => {
    const result = removeUnavailablePlugins(
      {
        collaborationPluginIds: ['office', 'old-a', 'old-b'],
        agentOverrides: [
          { agentId: 'a', addPluginIds: ['old-a', 'search'], excludePluginIds: ['old-b', 'office'] }
        ]
      },
      ['old-a', 'old-b']
    );
    expect(result).toEqual({
      collaborationPluginIds: ['office'],
      agentOverrides: [{ agentId: 'a', addPluginIds: ['search'], excludePluginIds: ['office'] }]
    });
  });

  it('cleans only the current agent scope without changing shared or other agent selections', () => {
    const combination = {
      collaborationPluginIds: ['office', 'old-shared'],
      agentOverrides: [
        { agentId: 'a', addPluginIds: ['old-private', 'search'], excludePluginIds: ['office'] },
        { agentId: 'b', addPluginIds: ['old-private'], excludePluginIds: [] }
      ]
    };
    const original = structuredClone(combination);
    const result = removeUnavailablePlugins(combination, ['old-shared', 'old-private'], 'a');
    expect(effectivePluginIds(result, 'a')).toEqual(['search']);
    expect(effectivePluginIds(result, 'b')).toEqual(effectivePluginIds(original, 'b'));
    expect(result.collaborationPluginIds).toEqual(original.collaborationPluginIds);
    expect(combination).toEqual(original);
    expect(removeUnavailablePlugins(result, ['old-shared', 'old-private'], 'a')).toEqual(result);
  });
  it('inherits collaboration plugins and applies one Agent add/exclude override', () => {
    const combination = normalizeCombination({
      collaborationPluginIds: ['platform-web-reader', 'platform-web-search'],
      agentOverrides: [
        {
          agentId: 'agent-a',
          addPluginIds: ['platform-fact-check'],
          excludePluginIds: ['platform-web-reader']
        }
      ]
    });

    expect(effectivePluginIds(combination, 'agent-a')).toEqual([
      'platform-fact-check',
      'platform-web-search'
    ]);
    expect(effectivePluginIds(combination, 'agent-b')).toEqual([
      'platform-web-reader',
      'platform-web-search'
    ]);
  });
});

describe('plugin combination footer styles', () => {
  it('does not apply the explanatory text color to the primary action label', () => {
    expect(pluginCombinationStyles).not.toMatch(/\.plugin-combination-footer\s+span\s*\{/);
  });

  it('keeps the modal close affordance compact and aligned with the surface', () => {
    expect(pluginCombinationStyles).toMatch(
      /\.plugin-combination-modal \.ant-modal-close\s*\{[^}]*width:\s*32px;[^}]*height:\s*32px;[^}]*border-radius:\s*8px;/s
    );
  });

  it('removes Ant shell padding so the catalog owns the full compact surface', () => {
    expect(pluginCombinationStyles).toMatch(
      /\.plugin-combination-modal\.ant-modal \.ant-modal-container\s*\{[^}]*padding:\s*0;/s
    );
    expect(pluginCombinationStyles).toMatch(
      /\.plugin-combination-modal \.ant-modal-body\s*\{[^}]*padding:\s*0;/s
    );
  });

  it('renders a quiet market end state instead of page buttons', () => {
    expect(pluginCombinationStyles).not.toMatch(/\.plugin-combination-market-pagination\s*\{/);
    expect(pluginCombinationStyles).toMatch(
      /\.plugin-combination-market-end\s*\{[^}]*font-size:\s*11px;[^}]*text-align:\s*center;/s
    );
  });

  it('keeps the directory visible without a second collapsed trigger', () => {
    expect(pluginCombinationStyles).not.toMatch(/\.plugin-combination-market-trigger/);
    expect(pluginCombinationStyles).toMatch(/\.plugin-combination-market-panel\s*\{/);
  });
});
