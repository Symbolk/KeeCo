import { describe, expect, it } from 'vitest';
import { isSandboxWorkspacePath, sandboxWorkspaceRoutePrefixes } from './sandboxWorkspaceRoutes';

describe('sandboxWorkspaceRoutes', () => {
  it('keeps the registered sandbox route prefixes centralized', () => {
    expect(sandboxWorkspaceRoutePrefixes).toEqual(['/workspace']);
  });

  it.each(['/workspace', '/workspace/', '/workspace/install-1', '/workspace/install-1/ui'])(
    'matches sandbox workspace path %s',
    (pathname) => {
      expect(isSandboxWorkspacePath(pathname)).toBe(true);
    }
  );

  it.each([
    '/',
    '/agent',
    '/aaas',
    '/market',
    '/market/agents',
    '/workspace-other',
    '/claw',
    '/artifacttrace'
  ])('does not match ordinary or product-specific path %s', (pathname) => {
    expect(isSandboxWorkspacePath(pathname)).toBe(false);
  });
});
