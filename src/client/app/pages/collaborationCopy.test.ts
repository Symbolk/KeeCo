import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollaboratorView, PluginCombinationView } from '@tlaic/shared/api';
import { collaborationRunsApi, collaborationsApi } from '@tlaic/shared/api';
import {
  combinationFromSelectedPluginIds,
  copiedCollaborationName,
  copyCollaborationWorkspace,
  copySelectionSummary,
  hasCopyableMemoryText,
  isLockedCopyCollaborator,
  loadCollaborationCopySnapshot,
  pluginIdsFromCombination,
  sourceCollaborationPreview
} from './collaborationCopy';

const owner: CollaboratorView = {
  collaborationId: 'source',
  principal: { type: 'human', id: 'user-me' },
  displayName: '周鹏',
  role: 'owner',
  scope: 'collaboration',
  scopeId: '',
  status: 'active',
  addedBy: { type: 'human', id: 'user-me' },
  reason: '',
  joinedAt: '2026-08-01T00:00:00Z'
};

const teammate: CollaboratorView = {
  ...owner,
  principal: { type: 'human', id: 'user-42' },
  displayName: '林然',
  role: 'contributor'
};

const agent: CollaboratorView = {
  ...owner,
  principal: { type: 'agent', id: 'agent-42' },
  displayName: '调研助手',
  role: 'contributor'
};

const plugins: PluginCombinationView = {
  collaborationPluginIds: ['plugin-search', 'plugin-memory'],
  agentOverrides: [
    {
      agentId: 'agent-42',
      addPluginIds: ['plugin-extra'],
      excludePluginIds: ['plugin-memory']
    }
  ]
};

describe('collaborationCopy helpers', () => {
  it('appends 副本 and stays within the create-name limit', () => {
    expect(copiedCollaborationName('周报协作')).toBe('周报协作 副本');
    expect(copiedCollaborationName('   ')).toBe('未命名协作 副本');
    const longName = '协'.repeat(160);
    const copied = copiedCollaborationName(longName);
    expect(Array.from(copied)).toHaveLength(160);
    expect(copied.endsWith(' 副本')).toBe(true);
  });

  it('locks the owner and the current human user', () => {
    expect(isLockedCopyCollaborator(owner, 'user-me')).toBe(true);
    expect(isLockedCopyCollaborator(teammate, 'user-me')).toBe(false);
    expect(isLockedCopyCollaborator(agent, 'user-me')).toBe(false);
  });

  it('collects unique plugin ids and rebuilds a filtered combination', () => {
    expect(pluginIdsFromCombination(plugins)).toEqual([
      'plugin-search',
      'plugin-memory',
      'plugin-extra'
    ]);
    expect(combinationFromSelectedPluginIds(plugins, ['plugin-search', 'plugin-extra'])).toEqual({
      collaborationPluginIds: ['plugin-search'],
      agentOverrides: [
        {
          agentId: 'agent-42',
          addPluginIds: ['plugin-extra'],
          excludePluginIds: []
        }
      ]
    });
  });

  it('treats empty HTML memory as not copyable', () => {
    expect(hasCopyableMemoryText('<p></p>')).toBe(false);
    expect(hasCopyableMemoryText('<p>记住截止日期</p>')).toBe(true);
  });

  it('summarizes the packed selection in plain language', () => {
    expect(sourceCollaborationPreview('一二三四五六七八九十十一十二十三十四十五')).toBe(
      '一二三四五六七八九十十一十二十三十四…'
    );
    expect(
      copySelectionSummary({ collaboratorCount: 1, pluginCount: 1, includeMemory: false })
    ).toBe('将复制 1 位协作者、1 个插件');
    expect(
      copySelectionSummary({ collaboratorCount: 2, pluginCount: 0, includeMemory: true })
    ).toBe('将复制 2 位协作者、0 个插件、协作记忆');
  });
});

describe('collaborationCopy workspace', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('loads collaborators, latest-run plugins, and collaboration memory', async () => {
    vi.spyOn(collaborationsApi, 'collaborators').mockResolvedValue({
      data: [owner, teammate, { ...agent, status: 'removed' }]
    } as never);
    vi.spyOn(collaborationRunsApi, 'run').mockResolvedValue({
      plugins
    } as never);
    vi.spyOn(collaborationsApi, 'memory').mockResolvedValue({
      documents: [{ entityType: 'collaboration', text: '<p>记住截止日期</p>' }]
    } as never);

    await expect(
      loadCollaborationCopySnapshot({
        collaborationId: 'source',
        title: '周报',
        purpose: 'general',
        latestRunId: 'run-1'
      })
    ).resolves.toEqual({
      collaborators: [owner, teammate],
      plugins: {
        collaborationPluginIds: ['plugin-memory', 'plugin-search'],
        agentOverrides: [
          {
            agentId: 'agent-42',
            addPluginIds: ['plugin-extra'],
            excludePluginIds: ['plugin-memory']
          }
        ]
      },
      memoryText: '<p>记住截止日期</p>'
    });
  });

  it('creates a collaboration, copies selected members and memory, and skips the owner', async () => {
    const create = vi.spyOn(collaborationsApi, 'create').mockResolvedValue({
      collaboration: { collaborationId: 'copied' }
    } as never);
    const addCollaborator = vi
      .spyOn(collaborationsApi, 'addCollaborator')
      .mockResolvedValue({} as never);
    vi.spyOn(collaborationsApi, 'memory')
      .mockResolvedValueOnce({
        documents: [{ entityType: 'collaboration', text: '<p>记住截止日期</p>' }]
      } as never)
      .mockResolvedValueOnce({
        documents: [
          {
            entityType: 'collaboration',
            entityId: 'copied',
            text: '',
            revision: 1,
            canEditText: true
          }
        ]
      } as never);
    const updateMemory = vi.spyOn(collaborationsApi, 'updateMemory').mockResolvedValue({} as never);

    const result = await copyCollaborationWorkspace({
      sourceCollaborationId: 'source',
      sourceTitle: '周报协作',
      purpose: 'automation',
      currentUserId: 'user-me',
      selection: {
        collaborators: [owner, teammate, agent],
        plugins,
        includeMemory: true
      }
    });

    expect(create).toHaveBeenCalledWith({ name: '周报协作 副本', purpose: 'automation' });
    expect(addCollaborator).toHaveBeenCalledTimes(2);
    expect(addCollaborator).toHaveBeenCalledWith({
      collaborationId: 'copied',
      principalType: 'human',
      principalId: 'user-42',
      role: 'contributor',
      scope: 'collaboration'
    });
    expect(addCollaborator).toHaveBeenCalledWith({
      collaborationId: 'copied',
      principalType: 'agent',
      principalId: 'agent-42',
      role: 'contributor',
      scope: 'collaboration'
    });
    expect(updateMemory).toHaveBeenCalledWith({
      collaborationId: 'copied',
      entityType: 'collaboration',
      entityId: 'copied',
      section: 'text',
      text: '<p>记住截止日期</p>',
      expectedRevision: 1
    });
    expect(result).toEqual({
      collaborationId: 'copied',
      name: '周报协作 副本',
      purpose: 'automation',
      plugins,
      addedCollaboratorCount: 2,
      failedCollaboratorCount: 0,
      memoryCopied: true
    });
  });
});

it('keeps the created destination when copying memory loses its response', async () => {
  vi.restoreAllMocks();
  const create = vi
    .spyOn(collaborationsApi, 'create')
    .mockResolvedValue({ collaboration: { collaborationId: 'already-created' } } as never);
  vi.spyOn(collaborationsApi, 'memory').mockRejectedValue(new Error('offline'));
  const result = await copyCollaborationWorkspace({
    sourceCollaborationId: 'source',
    sourceTitle: 'source',
    purpose: 'general',
    selection: { collaborators: [], plugins, includeMemory: true }
  });
  expect(result.collaborationId).toBe('already-created');
  expect(result.memoryCopied).toBe(false);
  expect(result.memoryCopyNotice).toContain('尚未确认');
  expect(create).toHaveBeenCalledOnce();
});

it.each(['plugins', 'memory'])(
  'does not present a failed %s read as an empty copy selection',
  async (part) => {
    vi.restoreAllMocks();
    vi.spyOn(collaborationsApi, 'collaborators').mockResolvedValue({ data: [] } as never);
    const run = vi.spyOn(collaborationRunsApi, 'run').mockResolvedValue({ plugins } as never);
    const memory = vi
      .spyOn(collaborationsApi, 'memory')
      .mockResolvedValue({ documents: [] } as never);
    if (part === 'plugins') run.mockRejectedValue(new Error('read unavailable'));
    else memory.mockRejectedValue(new Error('read unavailable'));
    await expect(
      loadCollaborationCopySnapshot({
        collaborationId: 'source',
        latestRunId: 'last',
        title: 'source',
        purpose: 'general'
      })
    ).rejects.toThrow('read unavailable');
  }
);
