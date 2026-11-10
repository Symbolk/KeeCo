import { afterEach, expect, it, vi } from 'vitest';
import {
  consumedWorkspaceDocumentLink,
  consumeWorkspaceDocumentLink
} from './workspaceDocumentLink';

const originalState = window.history.state;
afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(originalState, '');
});

it('keeps router state and scopes the receipt to a navigation entry', () => {
  const routerState = { key: 'current', idx: 2, usr: { from: 'chat' } };
  const url = window.location.href;
  window.history.replaceState(routerState, '');
  consumeWorkspaceDocumentLink('current-document');
  expect(window.history.state).toMatchObject(routerState);
  expect(window.location.href).toBe(url);
  expect(consumedWorkspaceDocumentLink('current-document')).toBe(true);
  expect(consumedWorkspaceDocumentLink('new-navigation')).toBe(false);
  window.history.replaceState({ key: 'new', idx: 3 }, '');
  expect(consumedWorkspaceDocumentLink('current-document')).toBe(false);
});

it('does not overwrite opaque history state or throw when history is restricted', () => {
  window.history.replaceState('opaque', '');
  consumeWorkspaceDocumentLink('document');
  expect(window.history.state).toBe('opaque');
  window.history.replaceState(null, '');
  vi.spyOn(window.history, 'replaceState').mockImplementation(() => {
    throw new DOMException('Restricted', 'SecurityError');
  });
  expect(() => consumeWorkspaceDocumentLink('document')).not.toThrow();
  expect(consumedWorkspaceDocumentLink('document')).toBe(false);
});
