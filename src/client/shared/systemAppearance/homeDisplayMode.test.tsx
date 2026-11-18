import { afterEach, expect, it, vi } from 'vitest';
import { readHomeDisplayMode, setHomeDisplayMode } from './homeDisplayMode';
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});
it('persists the home layout per account and leaves the last saved value on storage failure', () => {
  expect(readHomeDisplayMode('one')).toBe('cards');
  setHomeDisplayMode('list', 'one');
  expect(readHomeDisplayMode('one')).toBe('list');
  expect(readHomeDisplayMode('two')).toBe('cards');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('storage full');
  });
  expect(() => setHomeDisplayMode('cards', 'one')).toThrow('storage full');
  expect(readHomeDisplayMode('one')).toBe('list');
});
