import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { QuestionResultSequence } from './QuestionResultSequence';
import type { TimelineEntry } from './timelinePresentation';

afterEach(cleanup);
it('groups adjacent branches without moving a later branch across a recorded reply or approval', () => {
  const entries: TimelineEntry[] = ['branch-a', 'branch-b', 'approval', 'branch-c'].map(
    (itemId) => ({ kind: 'preview', itemId })
  );
  const { container } = render(
    <QuestionResultSequence
      entries={entries}
      parallelGroup={(entry) =>
        entry.kind === 'preview' && entry.itemId.startsWith('branch')
          ? 'same-delegation'
          : undefined
      }
      renderEntry={(entry) => (
        <span data-testid="event">{entry.kind === 'preview' ? entry.itemId : ''}</span>
      )}
    />
  );
  expect(screen.getAllByTestId('event').map((node) => node.textContent)).toEqual([
    'branch-a',
    'branch-b',
    'approval',
    'branch-c'
  ]);
  expect(
    [...container.querySelectorAll('.sess-parallel-branches')].map((node) => node.textContent)
  ).toEqual(['branch-abranch-b', 'branch-c']);
});
