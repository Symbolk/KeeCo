import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from 'antd';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCatalogNode } from '../model/agentDraftFactory';
import { WorkflowNodeFinder } from './WorkflowNodeFinder';

afterEach(cleanup);

describe('WorkflowNodeFinder', () => {
  it('finds by an internal id without making that id part of the user-facing result', () => {
    const onSelect = vi.fn();
    const generatedAnswer = createCatalogNode('ModelCall', 'generate-answer');
    Object.assign(generatedAnswer, { displayName: '生成最终答复' });
    render(
      <App>
        <WorkflowNodeFinder
          open
          nodes={[
            createCatalogNode('Prompt', 'compose-answer'),
            createCatalogNode('ModelCall', 'draft-answer'),
            generatedAnswer,
            createCatalogNode('End', 'end')
          ]}
          issueCountByNodeId={new Map([['generate-answer', 2]])}
          runtimeStatusByNodeId={new Map([['generate-answer', 'failed']])}
          onClose={() => undefined}
          onSelect={onSelect}
        />
      </App>
    );

    const dialog = screen.getByRole('dialog', { name: '定位节点' });
    const search = within(dialog).getByRole('textbox', { name: '搜索画布节点' });
    expect(search.getAttribute('placeholder')).toBe('按节点名称或用途搜索');
    fireEvent.change(search, {
      target: { value: 'generate-answer' }
    });

    expect(within(dialog).queryByText('提示词')).toBeNull();
    expect(within(dialog).getByText('生成最终答复')).toBeTruthy();
    expect(within(dialog).queryByText('generate-answer')).toBeNull();
    expect(within(dialog).getByText('2 个问题')).toBeTruthy();
    expect(within(dialog).getByText('失败')).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole('button', {
        name: '定位生成最终答复'
      })
    );
    expect(onSelect).toHaveBeenCalledWith('generate-answer');
  });
});
