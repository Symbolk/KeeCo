import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import WorkflowSteps from './WorkflowSteps';
import type { CardNode } from './workflowCardModel';

afterEach(cleanup);

it('exposes fork and join dependencies without drawing a sequence between sibling branches', () => {
  const nodes: CardNode[] = [
    { id: 'start', state: 'completed', depends_on: [] },
    { id: 'left', state: 'completed', depends_on: ['start'] },
    { id: 'right', state: 'skipped', depends_on: ['start'] },
    { id: 'finish', state: 'pending', depends_on: ['left', 'right'] }
  ];
  render(<WorkflowSteps nodes={nodes} />);
  const rows = screen.getAllByRole('listitem');
  expect(rows[0].querySelector('.sess-workflow-step-relation')?.textContent).toBe(
    '分支left · right'
  );
  expect(rows[3].querySelector('.sess-workflow-step-relation')?.textContent).toBe(
    '依赖left · right'
  );
  expect(rows[0].getAttribute('data-connected')).toBe('true');
  expect(rows[1].hasAttribute('data-connected')).toBe(false);
  expect(rows[2].getAttribute('data-connected')).toBe('true');
  expect(rows[3].hasAttribute('data-connected')).toBe(false);
  expect(rows[2].getAttribute('data-state')).toBe('skipped');
  expect(rows[3].querySelector('.sess-workflow-step-relation')?.closest('details')).toBeNull();
});

it('does not invent dependencies for historical receipts containing only ordered steps', () => {
  render(
    <WorkflowSteps
      nodes={[
        { id: 'first', state: 'completed', depends_on: [] },
        { id: 'second', state: 'completed', depends_on: [] }
      ]}
    />
  );
  for (const row of screen.getAllByRole('listitem')) {
    expect(row.hasAttribute('data-connected')).toBe(false);
    expect(row.querySelector('.sess-workflow-step-relation')).toBeNull();
  }
});

it('switches one inspector between nodes and a global prerequisite without losing graph context', () => {
  render(
    <WorkflowSteps
      nodes={[
        { id: 'create', state: 'awaiting_evidence', depends_on: [] },
        { id: 'readback', state: 'awaiting_evidence', depends_on: ['create'] }
      ]}
      renderDetails={(node) => <p>{node.id} evidence</p>}
      prerequisite={{ title: '身份确认', content: <p>identity evidence</p> }}
    />
  );
  expect(screen.getByText('create evidence')).toBeTruthy();
  expect(screen.queryByText('readback evidence')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /readback/ }));
  expect(screen.getByText('readback evidence')).toBeTruthy();
  expect(screen.queryByText('create evidence')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /身份确认/ }));
  expect(screen.getByText('identity evidence')).toBeTruthy();
  expect(screen.queryByText('readback evidence')).toBeNull();
  expect(screen.getByRole('list', { name: '节点状态' }).children).toHaveLength(2);
});
