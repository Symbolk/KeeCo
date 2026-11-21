import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionVersionCompare } from './SessionVersionCompare';

const api = vi.hoisted(() => ({
  describeSessionResource: vi.fn(),
  readSessionResourceText: vi.fn()
}));
vi.mock('../session/SessionAccess', () => ({ useSessionApi: () => api }));
vi.mock('../../components/advanced/fileExplorer/FileContentDiff', () => ({
  default: ({ original, modified }: { original: string; modified: string }) => (
    <div>
      {original} → {modified}
    </div>
  )
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const comparison = {
  component: 'version_compare',
  baseVersionRef: 'v2',
  headVersionRef: 'v3'
} as const;

it('reads only the two requested revisions after the reader opens the comparison', async () => {
  api.describeSessionResource.mockResolvedValue({
    name: '周报.md',
    contentLength: 80,
    mediaType: 'text/markdown'
  });
  api.readSessionResourceText.mockImplementation(async (_session, _resource, ref) =>
    ref === 'v2' ? '14:00' : '15:00'
  );
  render(
    <SessionVersionCompare sessionId="room" comparison={{ ...comparison, resourceId: 'week' }} />
  );
  expect(api.describeSessionResource).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(/v2 → v3/));
  expect(await screen.findByText('14:00 → 15:00')).toBeTruthy();
  expect(api.readSessionResourceText.mock.calls.map((args) => args.slice(0, 3))).toEqual([
    ['room', 'week', 'v2'],
    ['room', 'week', 'v3']
  ]);
});

it('never guesses a resource for older labels, and supports qualified references on retry', async () => {
  const view = render(<SessionVersionCompare sessionId="room" comparison={comparison} />);
  expect(view.container.querySelector('summary')).toBeNull();
  expect(api.describeSessionResource).not.toHaveBeenCalled();
  api.describeSessionResource.mockResolvedValue({ name: '周报.md', contentLength: 3000000 });
  view.rerender(
    <SessionVersionCompare
      sessionId="room"
      comparison={{ ...comparison, baseVersionRef: 'week@v2', headVersionRef: 'week@v3' }}
    />
  );
  fireEvent.click(screen.getByText(/v2 → v3/));
  expect((await screen.findByRole('alert')).textContent).toContain('2 MB');
  expect(api.readSessionResourceText).not.toHaveBeenCalled();
  api.describeSessionResource.mockResolvedValue({ name: '周报.md', contentLength: 50 });
  api.readSessionResourceText.mockResolvedValueOnce('原稿').mockResolvedValueOnce('定稿');
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByText('原稿 → 定稿')).toBeTruthy();
});
