import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreateActionsDropdown } from './CreateActionsDropdown';

const authState = vi.hoisted(() => ({
  user: null as { id: string; name: string; email: string; roles: string[] } | null
}));

vi.mock('../../shared/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/auth')>();
  return {
    ...actual,
    useCurrentUser: () => authState.user
  };
});

function tenantAdmin() {
  authState.user = { id: 'u1', name: 'Admin', email: 'admin@example.com', roles: ['tenant_admin'] };
}

function member() {
  authState.user = { id: 'u2', name: 'Member', email: 'member@example.com', roles: ['member'] };
}

describe('CreateActionsDropdown', () => {
  beforeEach(() => {
    tenantAdmin();
  });

  afterEach(() => {
    cleanup();
    authState.user = null;
    vi.restoreAllMocks();
  });

  it('renders nothing while unauthenticated', () => {
    authState.user = null;

    const { container } = render(
      <CreateActionsDropdown actions={[{ key: 'a', label: '动作', onClick: vi.fn() }]} />
    );

    expect(screen.queryByRole('button', { name: '创建' })).toBeNull();
    expect(container.firstChild).toBeNull();
  });

  it('lists allowed actions and dispatches the selected action', () => {
    const onModel = vi.fn();
    render(
      <CreateActionsDropdown
        actions={[
          { key: 'model', label: '新建模型', onClick: onModel },
          { key: 'skill', label: '导入开源技能', permissions: 'agent.manage', onClick: vi.fn() }
        ]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '创建' }));

    expect(screen.getByRole('menuitem', { name: '新建模型' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: '新建模型' }));
    expect(onModel).toHaveBeenCalledTimes(1);
  });

  it('hides actions the current role cannot use', () => {
    member();
    render(
      <CreateActionsDropdown
        actions={[
          { key: 'model', label: '新建模型', onClick: vi.fn() },
          { key: 'skill', label: '导入开源技能', permissions: 'agent.manage', onClick: vi.fn() },
          {
            key: 'workflow',
            label: '新建工作流',
            permissions: 'workflow.author',
            onClick: vi.fn()
          }
        ]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '创建' }));

    expect(screen.getByRole('menuitem', { name: '新建模型' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: '新建工作流' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: '导入开源技能' })).toBeNull();
  });

  it('treats a permission array as any-of', () => {
    member();
    render(
      <CreateActionsDropdown
        actions={[
          {
            key: 'workflow',
            label: '新建工作流',
            permissions: ['workflow.author', 'agent.manage'],
            onClick: vi.fn()
          }
        ]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '创建' }));

    expect(screen.getByRole('menuitem', { name: '新建工作流' })).toBeTruthy();
  });

  it('renders href actions as full-page links', () => {
    render(
      <CreateActionsDropdown
        actions={[
          { key: 'agent', label: '新建智能体', href: '/tenant/agent' },
          { key: 'model', label: '新建模型', onClick: vi.fn() }
        ]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '创建' }));

    const agentLink = screen.getByRole('menuitem', { name: '新建智能体' }).querySelector('a');
    expect(agentLink?.getAttribute('href')).toBe('/tenant/agent');
    expect(screen.getByRole('menuitem', { name: '新建模型' }).querySelector('a')).toBeNull();
  });

  it('honours the runtime visible gate and hides the button when nothing remains', () => {
    const { container } = render(
      <CreateActionsDropdown
        actions={[
          { key: 'model', label: '新建模型', visible: false, onClick: vi.fn() },
          {
            key: 'skill',
            label: '导入开源技能',
            permissions: 'agent.manage',
            visible: false,
            onClick: vi.fn()
          }
        ]}
      />
    );

    expect(screen.queryByRole('button', { name: '创建' })).toBeNull();
    expect(container.firstChild).toBeNull();
  });
});
