import { App } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collaborationResourcesApi } from '@keeco/plugins/builtin/sessions/client/api/collaborationResources';
import { CollaborationResourceWorkspace } from './CollaborationResourceWorkspace';
import { savedResource } from './collaborationResourceTestFixture';

vi.mock(
  '@keeco/plugins/builtin/sessions/client/api/collaborationChannel',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@keeco/plugins/builtin/sessions/client/api/collaborationChannel')
      >();
    return { ...actual, subscribeCollaborationEvents: vi.fn(() => () => {}) };
  }
);

vi.mock(
  '@keeco/plugins/builtin/sessions/client/api/collaborationResources',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@keeco/plugins/builtin/sessions/client/api/collaborationResources')
      >();
    return {
      ...actual,
      collaborationResourcesApi: {
        list: vi.fn(),
        save: vi.fn(),
        history: vi.fn(),
        reconcile: vi.fn()
      }
    };
  }
);

vi.mock('./collaborationArtifactWorkspace', () => ({
  CollaborationArtifactWorkspace: ({
    artifactCollection,
    onManage
  }: {
    artifactCollection: { id: string; title: string }[];
    onManage: (value: unknown) => void;
  }) => (
    <div>
      {artifactCollection.map((a) => (
        <button key={a.id} onClick={() => onManage(a)}>
          {a.title}
        </button>
      ))}
    </div>
  )
}));
vi.mock('./collaborationKnowledgeWorkspaces', () => ({
  CollaborationMaterialWorkspace: () => <div>资料</div>
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
function mount(items: React.ComponentProps<typeof CollaborationResourceWorkspace>['items'] = []) {
  return render(
    <App>
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
          })
        }
      >
        <CollaborationResourceWorkspace
          kind="artifact"
          collaborationId="collab-1"
          items={items}
          onPreview={() => {}}
        />
      </QueryClientProvider>
    </App>
  );
}
describe('resource catalog data flow', () => {
  it('loads another server page and retains both pages', async () => {
    vi.mocked(collaborationResourcesApi.list)
      .mockResolvedValueOnce({ data: [savedResource], hasMore: true, total: 2 })
      .mockResolvedValueOnce({
        data: [{ ...savedResource, id: 'resource-2', title: '第二份' }],
        hasMore: false,
        total: 2
      });
    mount();
    await screen.findByText('发布演示');
    fireEvent.click(screen.getByRole('button', { name: '加载更多（已加载 1 份）' }));
    await screen.findByText('第二份');
    expect(screen.getByText('发布演示')).toBeTruthy();
    expect(collaborationResourcesApi.list).toHaveBeenLastCalledWith('collab-1', 'artifact', 1, '');
  });
  it('edits metadata with the current revision and verified source', async () => {
    vi.mocked(collaborationResourcesApi.list).mockResolvedValue({
      data: [savedResource],
      hasMore: false,
      total: 1
    });
    vi.mocked(collaborationResourcesApi.history).mockResolvedValue({ data: [savedResource] });
    vi.mocked(collaborationResourcesApi.save).mockResolvedValue({
      ...savedResource,
      revision: 8,
      title: '新的标题'
    });
    mount();
    fireEvent.click(await screen.findByText('发布演示'));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '新的标题' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(collaborationResourcesApi.save).toHaveBeenCalled());
    expect(vi.mocked(collaborationResourcesApi.save).mock.calls[0][0]).toMatchObject({
      title: '新的标题',
      expectedRevision: 7,
      source: savedResource.source,
      kind: 'artifact'
    });
  });
});

it('reconciles historical run identities and reloads the durable catalog', async () => {
  vi.mocked(collaborationResourcesApi.list).mockResolvedValue({
    data: [savedResource],
    hasMore: false,
    total: 1
  });
  vi.mocked(collaborationResourcesApi.reconcile).mockResolvedValue({ reconciled: true });
  mount([
    { id: 'zip-old', kind: 'generated', title: '排期工具.zip', runId: 'run-old' },
    { id: 'zip-old-again', kind: 'generated', title: '排期工具.zip', runId: 'run-old' }
  ]);
  await waitFor(() =>
    expect(collaborationResourcesApi.reconcile).toHaveBeenCalledWith('collab-1', ['run-old'])
  );
  await waitFor(() => expect(collaborationResourcesApi.list).toHaveBeenCalledTimes(2));
  expect(collaborationResourcesApi.save).not.toHaveBeenCalled();
});

it('keeps existing artifacts visible when history reconciliation fails and supports retry', async () => {
  vi.mocked(collaborationResourcesApi.list).mockResolvedValue({
    data: [savedResource],
    hasMore: false,
    total: 1
  });
  vi.mocked(collaborationResourcesApi.reconcile)
    .mockRejectedValueOnce(new Error('temporarily unavailable'))
    .mockResolvedValue({ reconciled: true });
  mount([{ id: 'old-zip', kind: 'generated', title: '排期工具.zip', runId: 'run-old' }]);
  await screen.findByText('部分历史成果尚未同步');
  expect(screen.getByText('发布演示')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重试同步' }));
  await waitFor(() => expect(screen.queryByText('部分历史成果尚未同步')).toBeNull());
  expect(collaborationResourcesApi.reconcile).toHaveBeenCalledTimes(2);
});

it('discards the previous catalog and editor immediately when switching collaborations', async () => {
  vi.mocked(collaborationResourcesApi.list).mockImplementation((cid) =>
    cid === 'collab-1'
      ? Promise.resolve({ data: [savedResource], total: 1, hasMore: false })
      : new Promise(() => undefined)
  );
  vi.mocked(collaborationResourcesApi.history).mockResolvedValue({ data: [savedResource] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = (id: string) => (
    <App>
      <QueryClientProvider client={client}>
        <CollaborationResourceWorkspace
          kind="artifact"
          collaborationId={id}
          items={[]}
          onPreview={() => {}}
        />
      </QueryClientProvider>
    </App>
  );
  const view = render(page('collab-1'));
  fireEvent.click(await screen.findByText('发布演示'));
  expect(await screen.findByRole('dialog')).toBeTruthy();
  view.rerender(page('collab-2'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('发布演示')).toBeNull();
  expect(collaborationResourcesApi.save).not.toHaveBeenCalled();
});
