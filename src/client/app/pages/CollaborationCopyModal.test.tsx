import { App as AntdApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollaboratorView, ExecutionPluginCatalogItemView } from '@tlaic/shared/api';
import { collaborationRunsApi, collaborationsApi } from '@tlaic/shared/api';
import { CollaborationCopyModal } from './CollaborationCopyModal';

const catalogItems: ExecutionPluginCatalogItemView[] = [
  {
    id: 'plugin-search',
    contract: 'harness.tool.v1',
    category: 'tool',
    name: '网页检索',
    summary: '检索公开网页',
    providerName: '插件市场',
    availability: 'ready',
    configurationRequired: false,
    configurationStatus: 'not_required',
    selectable: true,
    removable: true,
    abilities: [],
    surfaces: []
  },
  {
    id: 'plugin-memory',
    contract: 'harness.memory.v1',
    category: 'memory',
    name: '记忆读写',
    summary: '读写协作记忆',
    providerName: '插件市场',
    availability: 'ready',
    configurationRequired: false,
    configurationStatus: 'not_required',
    selectable: true,
    removable: true,
    abilities: [],
    surfaces: []
  }
];

vi.mock('@tlaic/shared/hooks', () => ({
  useCollaborationPluginCatalog: () => ({
    data: { items: catalogItems },
    isLoading: false,
    error: null
  })
}));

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

function renderModal(onCopied = vi.fn()) {
  render(
    <AntdApp>
      <CollaborationCopyModal
        open
        source={{
          collaborationId: 'source',
          title: '周报协作',
          purpose: 'automation',
          latestRunId: 'run-1'
        }}
        currentUserId="user-me"
        currentUserName="周鹏"
        onCancel={vi.fn()}
        onCopied={onCopied}
      />
    </AntdApp>
  );
  return onCopied;
}

describe('CollaborationCopyModal', () => {
  beforeEach(() => {
    vi.spyOn(collaborationsApi, 'collaborators').mockResolvedValue({
      data: [owner, teammate]
    } as never);
    vi.spyOn(collaborationRunsApi, 'run').mockResolvedValue({
      plugins: {
        collaborationPluginIds: ['plugin-search', 'plugin-memory'],
        agentOverrides: []
      }
    } as never);
    vi.spyOn(collaborationsApi, 'memory').mockResolvedValue({
      documents: [
        {
          entityType: 'collaboration',
          entityId: 'source',
          text: '<p>记住截止日期</p>',
          revision: 3,
          canEditText: true
        }
      ]
    } as never);
    vi.spyOn(collaborationsApi, 'create').mockResolvedValue({
      collaboration: { collaborationId: 'copied' }
    } as never);
    vi.spyOn(collaborationsApi, 'addCollaborator').mockResolvedValue({} as never);
    vi.spyOn(collaborationsApi, 'updateMemory').mockResolvedValue({} as never);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('packs the copy as a compact checklist and copies the chosen set', async () => {
    const onCopied = renderModal();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('复制「周报协作」')).toBeTruthy();
    expect(within(dialog).queryByText(/带出需要的/)).toBeNull();
    expect(within(dialog).queryByText(/将复制/)).toBeNull();

    const collaborators = within(dialog).getByRole('region', { name: '协作者' });
    const plugins = within(dialog).getByRole('region', { name: '插件' });
    const memory = within(dialog).getByRole('region', { name: '记忆' });

    expect(within(collaborators).getByText('所有者')).toBeTruthy();
    expect(within(collaborators).queryByText(/作为新协作的所有者/)).toBeNull();
    expect(within(collaborators).queryByRole('checkbox', { name: /周鹏/ })).toBeNull();
    expect(
      (within(collaborators).getByRole('checkbox', { name: '林然' }) as HTMLInputElement).checked
    ).toBe(true);
    expect(
      (within(plugins).getByRole('checkbox', { name: '网页检索' }) as HTMLInputElement).checked
    ).toBe(true);
    expect(
      (within(memory).getByRole('checkbox', { name: '记忆' }) as HTMLInputElement).checked
    ).toBe(true);

    fireEvent.click(within(plugins).getByRole('button', { name: '全选插件' }));
    expect(
      (within(plugins).getByRole('checkbox', { name: '网页检索' }) as HTMLInputElement).checked
    ).toBe(false);
    fireEvent.click(within(plugins).getByRole('checkbox', { name: '网页检索' }));
    fireEvent.click(within(collaborators).getByRole('checkbox', { name: '林然' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '复制' }));

    await waitFor(() => {
      expect(onCopied).toHaveBeenCalledWith(
        expect.objectContaining({
          collaborationId: 'copied',
          name: '周报协作 副本',
          addedCollaboratorCount: 0,
          memoryCopied: true,
          plugins: {
            collaborationPluginIds: ['plugin-search'],
            agentOverrides: []
          }
        })
      );
    });
    expect(collaborationsApi.addCollaborator).not.toHaveBeenCalled();
    expect(collaborationsApi.updateMemory).toHaveBeenCalled();
  });

  it('explains empty memory without a disabled checkbox', async () => {
    vi.spyOn(collaborationsApi, 'memory').mockResolvedValue({
      documents: [{ entityType: 'collaboration', text: '' }]
    } as never);
    renderModal();
    const memory = await screen.findByRole('region', { name: '记忆' });
    expect(within(memory).getByText('无')).toBeTruthy();
    expect(within(memory).queryByRole('checkbox')).toBeNull();
  });
});
