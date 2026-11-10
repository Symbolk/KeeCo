// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Workflow } from '@keeco/shared/api';
import { WorkflowIdentityCell } from './WorkflowListPage';

const workflow: Workflow = {
  id: 'wf-报销问答',
  name: '报销制度问答',
  description: '根据制度回答报销问题',
  version: 3,
  createdBy: 'user-author',
  updatedBy: 'lihua',
  graph: {
    nodeCount: 4,
    kinds: [
      { kind: 'Start', count: 1 },
      { kind: 'ModelCall', count: 2 },
      { kind: 'End', count: 1 }
    ]
  }
};

describe('WorkflowIdentityCell', () => {
  it('renders the authored goal and does not invent a publish status', () => {
    render(<WorkflowIdentityCell workflow={workflow} />);

    expect(screen.getByText('报销制度问答')).toBeTruthy();
    expect(screen.getByText('根据制度回答报销问题')).toBeTruthy();
    expect(screen.queryByText('已发布')).toBeNull();
  });

  it('replaces the factory placeholder with an empty-goal hint', () => {
    render(
      <WorkflowIdentityCell workflow={{ ...workflow, description: '描述这个工作流要完成的目标' }} />
    );

    expect(screen.getByText('尚未填写目标')).toBeTruthy();
  });
});
