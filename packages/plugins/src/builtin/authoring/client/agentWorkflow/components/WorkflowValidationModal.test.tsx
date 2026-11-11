import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createGuidedWorkflowSpec } from '../model/agentDraftFactory';
import type { WorkflowValidationIssue } from '../model/workflowValidation';
import { WorkflowValidationModal } from './WorkflowValidationModal';

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  });
});

afterEach(cleanup);

describe('WorkflowValidationModal', () => {
  it('shows only check results without tabs or settings surfaces', () => {
    const spec = createGuidedWorkflowSpec({
      key: 'validation-modal',
      name: 'validation modal',
      goal: 'validation modal',
      sandbox: false
    });
    const issue: WorkflowValidationIssue = {
      code: 'configuration_mismatch',
      severity: 'error',
      path: 'graph.nodes[2].config.prompt.template',
      nodeId: 'compose-answer',
      message: '提示词不能为空。'
    };
    const onSelectIssue = vi.fn();

    render(
      <AntApp>
        <WorkflowValidationModal
          open
          spec={spec}
          issues={[issue]}
          onClose={() => undefined}
          onSelectIssue={onSelectIssue}
        />
      </AntApp>
    );

    const dialog = screen.getByRole('dialog', { name: '校验结果' });
    expect(dialog).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByRole('region', { name: '工作流设置' })).toBeNull();
    expect(screen.queryByRole('region', { name: '数据结构' })).toBeNull();
    expect(screen.getByText('提示词内容还没填写')).toBeTruthy();
    expect(screen.getByText('提示词模板 · 打开并处理')).toBeTruthy();
    expect(screen.queryByText('graph.nodes[2].config.prompt.template')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /提示词内容还没填写/ }));
    expect(onSelectIssue).toHaveBeenCalledWith(issue);
  });

  it('offers the reversible repair for an invalid connection', () => {
    const spec = createGuidedWorkflowSpec({
      key: 'connection-repair-modal',
      name: 'connection repair modal',
      goal: 'connection repair modal',
      sandbox: false
    });
    const issue: WorkflowValidationIssue = {
      code: 'duplicate_edge',
      severity: 'error',
      path: 'graph.controlEdges[1]',
      nodeId: 'compose-answer',
      edgeIndex: 1,
      message: '这条连线重复了。'
    };
    const onSelectIssue = vi.fn();

    render(
      <AntApp>
        <WorkflowValidationModal
          open
          spec={spec}
          issues={[issue]}
          onClose={() => undefined}
          onSelectIssue={onSelectIssue}
        />
      </AntApp>
    );

    expect(screen.getByText('连线 2 · 移除无效连线（可撤销）')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /这条连线已经失效/ }));
    expect(onSelectIssue).toHaveBeenCalledWith(issue);
  });

  it('reports a passing structure check without inventing issues', () => {
    const spec = createGuidedWorkflowSpec({
      key: 'passing-modal',
      name: 'passing modal',
      goal: 'passing modal',
      sandbox: false
    });

    render(
      <AntApp>
        <WorkflowValidationModal
          open
          spec={spec}
          issues={[]}
          onClose={() => undefined}
          onSelectIssue={() => undefined}
        />
      </AntApp>
    );

    expect(screen.getByText('工作流结构校验通过')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /打开并处理/ })).toBeNull();
  });

  it('closes through the dialog close action', () => {
    const spec = createGuidedWorkflowSpec({
      key: 'closing-modal',
      name: 'closing modal',
      goal: 'closing modal',
      sandbox: false
    });
    const onClose = vi.fn();

    render(
      <AntApp>
        <WorkflowValidationModal
          open
          spec={spec}
          issues={[]}
          onClose={onClose}
          onSelectIssue={() => undefined}
        />
      </AntApp>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
