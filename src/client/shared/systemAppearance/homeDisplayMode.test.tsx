import { afterEach, expect, it, vi } from 'vitest';
import { readHomeDisplayMode, setHomeDisplayMode } from './homeDisplayMode';
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});
it('persists the home layout per account and leaves the last saved value on storage failure', () => {
  expect(readHomeDisplayMode('one')).toBe('list');
  setHomeDisplayMode('cards', 'one');
  expect(readHomeDisplayMode('one')).toBe('cards');
  expect(readHomeDisplayMode('two')).toBe('list');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('storage full');
  });
  expect(() => setHomeDisplayMode('list', 'one')).toThrow('storage full');
  expect(readHomeDisplayMode('one')).toBe('cards');
});
