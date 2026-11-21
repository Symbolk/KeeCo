import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { KeeSharedSession } from '@keeco/contracts';
import { SharedGuidance } from './KeeSharedGuidance';

afterEach(cleanup);

it('keeps a draft pinned while another device changes the attention settings', async () => {
  const client = new QueryClient();
  const sent: unknown[] = [];
  const view = (revision: string, guidance: string) => {
    const data: KeeSharedSession = {
      sessionId: 'session',
      subjectId: 'kee',
      activity: [],
      events: [
        {
          id: 'decision',
          sessionId: 'session',
          sessionTitle: '展览入口',
          title: '入场安排',
          state: 'received',
          occurredAt: '2026-01-01T00:00:00Z',
          evidence: [],
          decisionSource: true,
          attention: {
            mode: 'active',
            observationMode: 'represent-owner',
            selfAvailable: true,
            revision,
            guidance
          }
        }
      ]
    };
    return (
      <QueryClientProvider client={client}>
        <SharedGuidance
          data={data}
          send={async (input) => {
            sent.push(input);
          }}
        />
      </QueryClientProvider>
    );
  };
  const { rerender } = render(view('first', '核对一号门'));
  fireEvent.click(screen.getByText('请这个 Kee 继续关注'));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '决定' }));
  fireEvent.click(await screen.findByText('入场安排'));
  fireEvent.change(screen.getByLabelText('关注条件'), { target: { value: '核对开放时间' } });
  rerender(view('second', '核对二号门'));
  const save = screen.getByRole('button', { name: '保存关注' });
  expect(save).toHaveProperty('disabled', true);
  expect(screen.getByRole('button', { name: '停止关注' })).toHaveProperty('disabled', true);
  expect(screen.getByRole('status').textContent).toContain('核对二号门');
  expect(screen.getByLabelText('关注条件')).toHaveProperty('value', '核对开放时间');
  expect(sent).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: '已核对，保留我的草稿' }));
  fireEvent.click(save);
  await waitFor(() =>
    expect(sent).toEqual([
      {
        action: 'attention',
        eventId: 'decision',
        expectedRevision: 'second',
        guidance: '核对开放时间',
        mode: 'represent-owner'
      }
    ])
  );
});
