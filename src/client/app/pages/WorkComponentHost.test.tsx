import { webcrypto } from 'node:crypto';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkComponentView, workComponentDigest, type WorkComponent } from '@tlaic/shared/agent';
import { WorkComponentHost, verifyWorkComponentIntent } from './WorkComponentHost';
import { mattersApi } from '@tlaic/shared/api';

const fixture = vi.hoisted(() => ({
  capture: vi.fn(),
  user: { id: 'user-1', tenantId: 'tenant-1' }
}));
vi.mock('@tlaic/shared/auth', () => ({ useCurrentUser: () => fixture.user }));
vi.mock('@tlaic/shared/hooks', () => ({
  useCaptureMatter: () => ({ mutateAsync: fixture.capture, isPending: false })
}));
vi.mock('@tlaic/shared/api', () => ({
  mattersApi: { get: vi.fn(), collaborationContext: vi.fn() }
}));
const chart: WorkComponent = {
  schemaVersion: 1,
  id: 'quality',
  kind: 'chart',
  title: '不良率跟进',
  source: { kind: 'inline', label: '检查结果' },
  points: [{ id: 'a', label: '产线 A', value: 3 }],
  actions: ['capture_matter', 'analyze']
};
const show = (onAnalyze = vi.fn()) =>
  render(
    <MemoryRouter>
      <WorkComponentHost collaborationId="collab-1" onAnalyze={onAnalyze}>
        <WorkComponentView component={chart} />
      </WorkComponentHost>
    </MemoryRouter>
  );
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.mocked(mattersApi.collaborationContext).mockResolvedValue({} as never);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('replays the exact reviewed capture after a lost response and remount', async () => {
  fixture.capture
    .mockRejectedValueOnce(new Error('响应超时'))
    .mockResolvedValue({ matter: { matterId: 'matter-1' }, goalOutcome: 'pending' });
  const first = show();
  fireEvent.click(screen.getByRole('button', { name: /产线 A/ }));
  fireEvent.click(screen.getByRole('button', { name: '作为事项跟进' }));
  fireEvent.click(await screen.findByRole('button', { name: '确认保存事项' }));
  await screen.findByText('响应超时');
  const request = fixture.capture.mock.calls[0][0];
  first.unmount();
  show();
  fireEvent.click(screen.getByRole('button', { name: /产线 A/ }));
  fireEvent.click(screen.getByRole('button', { name: '作为事项跟进' }));
  fireEvent.click(await screen.findByRole('button', { name: '重试同一份内容' }));
  await waitFor(() => expect(fixture.capture).toHaveBeenCalledTimes(2));
  expect(fixture.capture.mock.calls[1][0]).toEqual(request);
  expect(JSON.parse(request.memory).selectedIds).toEqual(['a']);
  expect((await screen.findByRole('status')).textContent).toContain('事项已保存');
});
it('keeps snapshot data usable after updates and checks current access', async () => {
  const component: WorkComponent = {
    ...chart,
    source: { kind: 'matter', id: 'matter-1', rowVersion: 3, factRevision: 1, label: '原事项' }
  };
  const intent = {
    component,
    componentDigest: await workComponentDigest(component),
    requestId: 'request',
    action: 'capture_matter' as const,
    selectedIds: ['a']
  };
  vi.mocked(mattersApi.get).mockResolvedValue({ rowVersion: 4, factRevision: 1 } as never);
  await expect(verifyWorkComponentIntent(intent)).resolves.toEqual(component.points);
  vi.mocked(mattersApi.get).mockRejectedValue(new Error('不可访问'));
  await expect(verifyWorkComponentIntent(intent)).rejects.toThrow('不可访问');
  expect(fixture.capture).not.toHaveBeenCalled();
});
it('prefills selected data for review without starting a Run', async () => {
  const onAnalyze = vi.fn();
  show(onAnalyze);
  fireEvent.click(screen.getByRole('button', { name: /产线 A/ }));
  fireEvent.click(screen.getByRole('button', { name: '分析所选数据' }));
  await waitFor(() => expect(onAnalyze).toHaveBeenCalledOnce());
  expect(onAnalyze.mock.calls[0][0]).toContain('产线 A');
  expect(fixture.capture).not.toHaveBeenCalled();
});

it('keeps workspace input mounted while resetting component selections on a collaboration change', () => {
  function Workspace() {
    const [value, setValue] = useState('');
    return (
      <>
        <input
          aria-label="工作区输入"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        <WorkComponentView component={chart} />
      </>
    );
  }
  const page = (collaborationId: string) => (
    <MemoryRouter>
      <WorkComponentHost collaborationId={collaborationId} onAnalyze={vi.fn()}>
        <Workspace />
      </WorkComponentHost>
    </MemoryRouter>
  );
  const view = render(page('collab-1'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '保留的输入' } });
  fireEvent.click(screen.getByRole('button', { name: /产线 A/ }));
  const input = screen.getByRole('textbox');
  view.rerender(page('collab-2'));
  expect(screen.getByRole('textbox')).toBe(input);
  expect((input as HTMLInputElement).value).toBe('保留的输入');
  expect(screen.getByRole('button', { name: /产线 A/ }).getAttribute('aria-pressed')).toBe('false');
});
