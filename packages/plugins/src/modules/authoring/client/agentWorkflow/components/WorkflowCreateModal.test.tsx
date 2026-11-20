// @vitest-environment jsdom

import { App as AntApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Workflow } from '@keeco/shared/api/types/workflow';
import { WorkflowCreateModal } from './WorkflowCreateModal';

const createWorkflow = vi.hoisted(() => ({
  isPending: false,
  mutateAsync: vi.fn()
}));

vi.mock('@keeco/shared/hooks', () => ({
  useCreateWorkflow: () => createWorkflow
}));
vi.mock('@keeco/plugins/builtin/authoring/client/hooks/agentLifecycle', () => ({
  useCreateWorkflow: () => createWorkflow
}));

const createdWorkflow: Workflow = {
  id: 'workflow-new',
  name: '报销审批流',
  description: '校验单据并完成分级审批',
  version: 1
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  createWorkflow.isPending = false;
});

describe('WorkflowCreateModal', () => {
  it('creates an initial draft from name, description and tags', async () => {
    createWorkflow.mutateAsync.mockResolvedValue(createdWorkflow);
    const onCreated = vi.fn();

    render(
      <AntApp>
        <WorkflowCreateModal open onCancel={vi.fn()} onCreated={onCreated} />
      </AntApp>
    );

    fireEvent.change(screen.getByRole('textbox', { name: '名称' }), {
      target: { value: '  报销审批流  ' }
    });
    fireEvent.change(screen.getByRole('textbox', { name: '目标' }), {
      target: { value: '  校验单据并完成分级审批  ' }
    });
    fireEvent.click(screen.getByRole('button', { name: '名称与目标的多语言' }));
    fireEvent.change(screen.getByLabelText('显示名称 · English'), {
      target: { value: 'Expense approval' }
    });
    fireEvent.change(screen.getByLabelText('描述 · English'), {
      target: { value: 'Review expense claims' }
    });
    const tagInput = screen.getByLabelText('标签');
    fireEvent.change(tagInput, { target: { value: 'Finance' } });
    fireEvent.keyDown(tagInput, { key: 'Enter', code: 'Enter' });
    fireEvent.change(tagInput, { target: { value: 'approval' } });
    fireEvent.keyDown(tagInput, { key: 'Enter', code: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: '创建并编辑' }));

    await waitFor(() => expect(createWorkflow.mutateAsync).toHaveBeenCalledTimes(1));
    const request = createWorkflow.mutateAsync.mock.calls[0]?.[0];
    expect(request).toMatchObject({
      name: '报销审批流',
      spec: {
        metadata: {
          name: '报销审批流',
          description: '校验单据并完成分级审批',
          i18n: {
            defaultLocale: 'zh-CN',
            translations: { en: { name: 'Expense approval', description: 'Review expense claims' } }
          },
          tags: ['finance', 'approval']
        }
      }
    });
    expect(request.spec.metadata.key).toMatch(/^[a-z0-9][a-z0-9_-]{0,127}$/);
    expect(onCreated).toHaveBeenCalledWith(createdWorkflow);
  });

  it('keeps translation fields behind the multilingual toggle by default', () => {
    render(
      <AntApp>
        <WorkflowCreateModal open onCancel={vi.fn()} onCreated={vi.fn()} />
      </AntApp>
    );

    expect(screen.queryByLabelText('显示名称 · English')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '名称与目标的多语言' }));
    expect(screen.getByLabelText('显示名称 · English')).not.toBeNull();
    expect(
      screen.getByRole('button', { name: '在 KeeCo 中描述需求' }).hasAttribute('disabled')
    ).toBe(true);
  });
});
