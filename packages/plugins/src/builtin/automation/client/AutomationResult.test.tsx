import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ConfigProvider } from '@keeco/components/basic';
import { AutomationResult } from './AutomationResult';
import { AutomationUIHostContext, type AutomationUIHost } from './host';
import type { AutomationRunRecord } from './automationTaskModel';
const result = vi.hoisted(() => ({
  data: {
    payload: null as unknown,
    reports: [] as { artifactId: string; title: string; previewUrl: string; downloadUrl: string }[]
  }
}));
vi.mock('@keeco/plugins/builtin/sessions/client/hooks/executions', () => ({
  useAgentExecutionResult: () => ({ ...result, isLoading: false, error: null, refetch: vi.fn() })
}));
const run = {
  id: 'run',
  automationId: 'task',
  automationName: '每周简报',
  status: 'succeeded',
  scheduledAt: '2026-11-13T00:00:00Z',
  executionId: 'execution'
} satisfies AutomationRunRecord;
function show(payload: unknown) {
  result.data = { payload, reports: [] };
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <AutomationUIHostContext.Provider
        value={{ MessageText: ({ text }) => <p>{text}</p> } as AutomationUIHost}
      >
        <AutomationResult run={run} onClose={vi.fn()} />
      </AutomationUIHostContext.Provider>
    </ConfigProvider>
  );
}
it('keeps structured results available behind an explicit disclosure', () => {
  show({ total: 3, completed: true });
  const details = screen.getByText('查看原始结果').closest('details')!;
  expect(details.open).toBe(false);
  fireEvent.click(screen.getByText('查看原始结果'));
  expect(details.open).toBe(true);
  expect(details.textContent).toContain('"total": 3');
});
it('preserves a zero result instead of treating it as missing', () => {
  show(0);
  expect(screen.getByText('0')).toBeTruthy();
  expect(screen.queryByText('本次任务没有生成可展示的内容')).toBeNull();
});
it('explains an empty result without displaying null', () => {
  show(null);
  expect(screen.getByText('本次任务没有生成可展示的内容')).toBeTruthy();
  expect(screen.queryByText('null')).toBeNull();
});
