import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { expect, it, vi } from 'vitest';
import { confirmLocalFolder } from '../apps/desktop/src/local-folder-trust.js';

const construct = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({ BrowserWindow: construct }));

function openPrompt() {
  const parent = Object.assign(new EventEmitter(), { webContents: new EventEmitter() });
  const contents = Object.assign(new EventEmitter(), {
    executeJavaScript: vi.fn(() => new Promise(() => {}))
  });
  let closed = false;
  const windowEvents = new EventEmitter();
  const prompt = Object.assign(windowEvents, {
    webContents: contents,
    loadURL: vi.fn(async () => {}),
    show: vi.fn(),
    isDestroyed: () => closed,
    destroy() {
      closed = true;
      windowEvents.emit('closed');
    }
  });
  construct.mockImplementation(function () {
    return prompt;
  });
  const decision = confirmLocalFolder(
    parent as unknown as BrowserWindow,
    '/local/<folder>',
    'zh-CN'
  );
  return { parent, contents, prompt, decision };
}

it('treats Escape as cancellation and releases listeners on the parent', async () => {
  const { parent, contents, prompt, decision } = openPrompt();
  await vi.waitFor(() => expect(prompt.show).toHaveBeenCalledOnce());
  const preventDefault = vi.fn();
  contents.emit('before-input-event', { preventDefault }, { type: 'keyDown', key: 'Escape' });
  expect(await decision).toBe('cancel');
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(prompt.isDestroyed()).toBe(true);
  expect(parent.listenerCount('hide')).toBe(0);
  expect(parent.webContents.listenerCount('did-navigate')).toBe(0);
});

it.each(['cancel', 'browse', 'trust'] as const)(
  'returns the explicit %s button choice',
  async (choice) => {
    const { contents, decision } = openPrompt();
    contents.executeJavaScript.mockResolvedValueOnce(choice);
    expect(await decision).toBe(choice);
  }
);
