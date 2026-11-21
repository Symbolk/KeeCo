import { webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkComponentBridgeContext, WorkComponentView } from './WorkComponent';
import { parseWorkComponent, type WorkComponent } from './workComponentProtocol';

const chart: WorkComponent = {
  schemaVersion: 1,
  id: 'quality',
  kind: 'chart',
  title: '不良率对比',
  source: { kind: 'inline', label: '本次检查结果' },
  points: [
    { id: 'a', label: '产线 A', value: 3 },
    { id: 'b', label: '产线 B', value: 7 }
  ],
  unit: '%',
  actions: ['analyze', 'capture_matter']
};
beforeEach(() => vi.stubGlobal('crypto', webcrypto));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('requires selection and only exposes actions provided by the host', async () => {
  const dispatch = vi
    .fn()
    .mockResolvedValue({ requestId: 'receipt', status: 'prepared', message: '已放入输入框' });
  render(
    <WorkComponentBridgeContext.Provider value={{ actions: ['analyze'], dispatch }}>
      <WorkComponentView component={chart} />
    </WorkComponentBridgeContext.Provider>
  );
  expect(screen.queryByRole('button', { name: '作为事项跟进' })).toBeNull();
  expect(screen.getByRole('button', { name: '分析所选数据' }).hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /产线 B/ }));
  fireEvent.click(screen.getByRole('button', { name: '分析所选数据' }));
  await waitFor(() => expect(dispatch).toHaveBeenCalledOnce());
  expect(dispatch.mock.calls[0][0]).toMatchObject({
    selectedIds: ['b'],
    action: 'analyze',
    component: chart
  });
  expect(dispatch.mock.calls[0][0].componentDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
  expect((await screen.findByRole('status')).textContent).toContain('已放入输入框');
});
it('retains selection after a failed action and never renders a success receipt', async () => {
  const dispatch = vi.fn().mockRejectedValue(new Error('来源事项已更新'));
  render(
    <WorkComponentBridgeContext.Provider value={{ actions: ['capture_matter'], dispatch }}>
      <WorkComponentView component={chart} />
    </WorkComponentBridgeContext.Provider>
  );
  fireEvent.click(screen.getByRole('button', { name: /产线 A/ }));
  fireEvent.click(screen.getByRole('button', { name: '作为事项跟进' }));
  expect((await screen.findByRole('alert')).textContent).toContain('来源事项已更新');
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByRole('button', { name: /产线 A/ }).getAttribute('aria-pressed')).toBe('true');
});
it('rejects unsupported versions, duplicate row IDs and invalid resource actions', () => {
  expect(parseWorkComponent(JSON.stringify({ ...chart, schemaVersion: 2 }))).toBeUndefined();
  expect(
    parseWorkComponent(JSON.stringify({ ...chart, points: [chart.points[0], chart.points[0]] }))
  ).toBeUndefined();
  expect(
    parseWorkComponent(JSON.stringify({ ...chart, actions: ['open_matter'] }))
  ).toBeUndefined();
  expect(
    parseWorkComponent(JSON.stringify({ ...chart, actions: ['execute_javascript'] }))
  ).toBeUndefined();
  expect(
    parseWorkComponent(JSON.stringify({ ...chart, endpoint: 'https://external.example/execute' }))
  ).toBeUndefined();
  expect(
    parseWorkComponent(
      JSON.stringify({ ...chart, source: { ...chart.source, token: 'untrusted' } })
    )
  ).toBeUndefined();
  expect(
    parseWorkComponent(
      JSON.stringify({ ...chart, points: [{ ...chart.points[0], onClick: 'run()' }] })
    )
  ).toBeUndefined();
});
it('renders cell contents as text and stays read-only without an application bridge', () => {
  render(
    <WorkComponentView
      component={{
        schemaVersion: 1,
        id: 'table',
        kind: 'table',
        title: '检查表',
        source: { kind: 'inline', label: '检查结果' },
        columns: [{ id: 'name', label: '项目' }],
        rows: [{ id: 'a', cells: ['<script>send()</script>'] }],
        actions: ['capture_matter']
      }}
    />
  );
  expect(screen.getByText('<script>send()</script>')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '作为事项跟进' })).toBeNull();
  expect(document.querySelector('script')).toBeNull();
});
