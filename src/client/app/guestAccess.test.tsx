import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GuestAccessEmpty } from '@keeco/components/advanced/auth/GuestAccess';

vi.mock('@keeco/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth')>();
  return { ...actual, useAuth: () => ({ status: 'unauthenticated', user: null }) };
});
vi.mock('@keeco/shared/auth/authChallengeContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth/authChallengeContext')>();
  return {
    ...actual,
    useAuthChallenge: () => ({
      loginOpen: false,
      requestLogin: vi.fn(),
      closeLogin: vi.fn()
    })
  };
});

describe('GuestAccessEmpty', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders the page empty state without a sign-in action', () => {
    render(<GuestAccessEmpty description="登录后查看智能体" />);

    expect(document.querySelector('.guest-access-empty-page')).toBeTruthy();
    expect(screen.getByText('登录后查看智能体')).toBeTruthy();
    expect(screen.queryByText('同步会话、目录和个人能力')).toBeNull();
    expect(screen.queryByRole('button', { name: '去登录' })).toBeNull();
  });

  it('renders a compact rail empty state without the page hint', () => {
    render(<GuestAccessEmpty variant="rail" description="登录后查看历史会话" />);

    expect(document.querySelector('.guest-access-empty-rail')).toBeTruthy();
    expect(screen.getByText('登录后查看历史会话')).toBeTruthy();
    expect(screen.queryByText('同步会话、目录和个人能力')).toBeNull();
    expect(screen.queryByRole('button', { name: '去登录' })).toBeNull();
  });
});
