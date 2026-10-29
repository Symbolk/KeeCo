import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BusinessWorkflowView } from '@keeco/contracts';
import BusinessWorkflowPanel from './BusinessWorkflowPanel';
import { readBusinessWorkflow } from './businessWorkflowApi';

vi.mock('./businessWorkflowApi', () => ({
  readBusinessWorkflow: vi.fn(),
  exportBusinessWorkflow: vi.fn()
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const workflow: BusinessWorkflowView = {
  id: 'workflow',
  sessionId: 'session',
  name: '订单查询',
  goal: '读取指定客户订单',
  entryUrl: 'https://example.test/',
  version: 4,
  analyses: [],
  revisions: [
    {
      revision: 1,
      goal: '原版本目标',
      digest: 'a',
      steps: [{ key: 'query', title: '查询旧字段', kind: 'click' }],
      parameters: [],
      criteria: ['客户匹配'],
      evidenceIds: [],
      warnings: []
    },
    {
      revision: 2,
      digest: 'b',
      steps: [{ key: 'query', title: '查询新字段', kind: 'click' }],
      parameters: [],
      criteria: ['客户匹配'],
      evidenceIds: [],
      warnings: []
    }
  ],
  executions: []
};
it('recovers failed reads, keeps the selected revision and returns exact draft context to the conversation', async () => {
  vi.mocked(readBusinessWorkflow)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ workflow });
  const ask = vi.fn();
  render(<BusinessWorkflowPanel id="workflow" onTitle={() => {}} onAsk={ask} />);
  expect((await screen.findByRole('alert')).textContent).toContain('offline');
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByText('查询新字段')).toBeTruthy();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '版本' }));
  fireEvent.click(await screen.findByText('1', { selector: '.ant-select-item-option-content' }));
  expect(screen.getByText('查询旧字段')).toBeTruthy();
  expect(screen.getByText('原版本目标')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '在会话中修改' }));
  expect(ask).toHaveBeenCalledWith(expect.stringContaining('草稿 workflow，版本 1'));
  expect(screen.queryByRole('button', { name: '导出技能' })).toBeNull();
});
it('ignores a stale response after switching the resource', async () => {
  let resolve!: (value: { workflow: BusinessWorkflowView }) => void;
  vi.mocked(readBusinessWorkflow)
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    )
    .mockResolvedValue({ workflow: { ...workflow, id: 'next', goal: '新的目标' } });
  const view = render(<BusinessWorkflowPanel id="old" onTitle={() => {}} />);
  view.rerender(<BusinessWorkflowPanel id="next" onTitle={() => {}} />);
  await screen.findByText('新的目标');
  resolve({ workflow });
  await waitFor(() => expect(screen.queryByText('读取指定客户订单')).toBeNull());
});
