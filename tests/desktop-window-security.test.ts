import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createSenderGuard,
  installLocalBootstrapBroker,
  installSessionGuards,
  installWebContentsGuards,
  sameOrigin
} from '../apps/desktop/src/window-security.js';

/**
 * Electron navigation, permission and download guards (A05).
 *
 * `window-security.ts` is the only thing standing between the managed
 * renderer and a second origin, so its decisions are asserted with fake
 * Electron objects instead of inferred from `main.ts`:
 *
 * 1. navigation and redirects leave the trusted origin only via the system
 *    browser, never by carrying the renderer there;
 * 2. webview attachment is always refused;
 * 3. permission requests and checks grant only clipboard-sanitized-write and
 *    fullscreen, plus top-level audio capture, only from the trusted origin;
 * 4. downloads from another origin are cancelled;
 * 5. IPC is accepted only from the main frame of the main window on the
 *    trusted origin.
 *
 * WRITTEN, NOT RUN: development freeze. A05 runs it during unified isolated
 * verification.
 */

const { openExternal } = vi.hoisted(() => ({ openExternal: vi.fn(async () => undefined) }));

vi.mock('electron', () => ({
  shell: { openExternal }
}));

const ORIGIN = 'http://127.0.0.1:4310';

interface RecordedHandlers {
  [event: string]: (...args: unknown[]) => void;
}

function fakeContents(): {
  contents: unknown;
  handlers: RecordedHandlers;
  openHandler: (url: string) => { action: string };
} {
  const handlers: RecordedHandlers = {};
  let openHandler: (details: { url: string }) => { action: string } = () => ({ action: 'deny' });
  const contents = {
    setWindowOpenHandler: (handler: (details: { url: string }) => { action: string }) => {
      openHandler = handler;
    },
    on: (event: string, handler: (...args: unknown[]) => void) => {
      handlers[event] = handler;
    }
  };
  return {
    contents,
    handlers,
    openHandler: (url) => openHandler({ url })
  };
}

function fakeApp(): {
  app: unknown;
  emit: (event: string, contents: unknown) => void;
} {
  const listeners = new Map<string, (event: unknown, contents: unknown) => void>();
  return {
    app: {
      on: (event: string, listener: (event: unknown, contents: unknown) => void) => {
        listeners.set(event, listener);
      }
    },
    emit: (event, contents) => {
      listeners.get(event)?.({}, contents);
    }
  };
}

function event(): { prevented: boolean; preventDefault(): void } {
  return {
    prevented: false,
    preventDefault() {
      this.prevented = true;
    }
  };
}

beforeEach(() => {
  openExternal.mockClear();
});

describe('sameOrigin', () => {
  it('compares protocol and host, not the path', () => {
    expect(sameOrigin(`${ORIGIN}/session/1`, ORIGIN)).toBe(true);
    expect(sameOrigin(ORIGIN, ORIGIN)).toBe(true);
    expect(sameOrigin('http://127.0.0.1:4311/x', ORIGIN)).toBe(false);
    expect(sameOrigin('https://127.0.0.1:4310/x', ORIGIN)).toBe(false);
    expect(sameOrigin('https://example.com/', ORIGIN)).toBe(false);
    expect(sameOrigin('not a url', ORIGIN)).toBe(false);
    expect(sameOrigin(ORIGIN, null)).toBe(false);
  });
});

describe('web contents guards', () => {
  function install(origin: string | null = ORIGIN) {
    const { app, emit } = fakeApp();
    installWebContentsGuards(app as never, () => origin);
    const surface = fakeContents();
    emit('web-contents-created', surface.contents);
    return surface;
  }

  it('denies every window open; same-origin is not handed out, external http(s) is', () => {
    const surface = install();
    expect(surface.openHandler(`${ORIGIN}/session/2`).action).toBe('deny');
    expect(openExternal).not.toHaveBeenCalled();
    expect(surface.openHandler('https://example.com/doc').action).toBe('deny');
    expect(openExternal).toHaveBeenCalledWith('https://example.com/doc');
  });

  it('refuses webview attachment', () => {
    const surface = install();
    const attach = event();
    surface.handlers['will-attach-webview']?.(attach);
    expect(attach.prevented).toBe(true);
  });

  it('lets same-origin navigation through and blocks a foreign one', () => {
    const surface = install();

    const same = event();
    surface.handlers['will-navigate']?.(same, `${ORIGIN}/settings`);
    expect(same.prevented).toBe(false);
    expect(openExternal).not.toHaveBeenCalled();

    const foreign = event();
    surface.handlers['will-navigate']?.(foreign, 'https://example.com/phish');
    expect(foreign.prevented).toBe(true);
    expect(openExternal).toHaveBeenCalledWith('https://example.com/phish');
  });

  it('drops a non-http(s) navigation without opening anything', () => {
    const surface = install();
    const target = event();
    surface.handlers['will-navigate']?.(target, 'file:///etc/passwd');
    expect(target.prevented).toBe(true);
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('guards a main-frame redirect but not a subframe one', () => {
    const surface = install();

    const mainFrame = event();
    surface.handlers['will-redirect']?.(mainFrame, 'https://example.com/', false, true);
    expect(mainFrame.prevented).toBe(true);

    const subframe = event();
    surface.handlers['will-redirect']?.(subframe, 'https://example.com/', false, false);
    expect(subframe.prevented).toBe(false);
  });

  it('treats every navigation as foreign when the origin is not known yet', () => {
    const surface = install(null);
    const target = event();
    surface.handlers['will-navigate']?.(target, `${ORIGIN}/`);
    expect(target.prevented).toBe(true);
  });
});

describe('session guards', () => {
  interface SessionSurface {
    session: unknown;
    request: (
      contents: { getURL(): string },
      permission: string,
      details: { requestingUrl?: string; isMainFrame?: boolean; mediaTypes?: string[] | undefined }
    ) => boolean;
    check: (
      contents: { getURL(): string } | null,
      permission: string,
      requestingOrigin: string,
      details?: { isMainFrame?: boolean; mediaType?: string | undefined }
    ) => boolean;
    download: (url: string) => boolean;
  }

  function install(origin: string | null = ORIGIN): SessionSurface {
    let requestHandler:
      | ((
          contents: { getURL(): string },
          permission: string,
          callback: (allowed: boolean) => void,
          details: {
            requestingUrl?: string;
            isMainFrame?: boolean;
            mediaTypes?: string[] | undefined;
          }
        ) => void)
      | null = null;
    let checkHandler:
      | ((
          contents: { getURL(): string } | null,
          permission: string,
          requestingOrigin: string,
          details?: { isMainFrame?: boolean; mediaType?: string | undefined }
        ) => boolean)
      | null = null;
    let downloadHandler:
      ((event: { preventDefault(): void }, item: { getURL(): string }) => void) | null = null;
    const fakeSession = {
      setPermissionRequestHandler: (handler: typeof requestHandler) => {
        requestHandler = handler;
      },
      setPermissionCheckHandler: (handler: typeof checkHandler) => {
        checkHandler = handler;
      },
      on: (event: string, handler: typeof downloadHandler) => {
        if (event === 'will-download') downloadHandler = handler;
      }
    };
    installSessionGuards(fakeSession as never, () => origin);
    return {
      session: fakeSession,
      request: (contents, permission, details) => {
        let allowed = false;
        requestHandler?.(
          contents,
          permission,
          (value) => {
            allowed = value;
          },
          details
        );
        return allowed;
      },
      check: (contents, permission, requestingOrigin, details = {}) => {
        return checkHandler?.(contents, permission, requestingOrigin, details) ?? false;
      },
      download: (url) => {
        const target = event();
        downloadHandler?.(target, { getURL: () => url });
        return target.prevented;
      }
    };
  }

  it('grants only clipboard-sanitized-write and fullscreen from the trusted origin', () => {
    const surface = install();
    const inside = { getURL: () => `${ORIGIN}/session` };
    expect(
      surface.request(inside, 'clipboard-sanitized-write', { requestingUrl: `${ORIGIN}/` })
    ).toBe(true);
    expect(surface.request(inside, 'fullscreen', {})).toBe(true);
    expect(surface.request(inside, 'notifications', {})).toBe(false);
    expect(surface.request(inside, 'media', {})).toBe(false);
  });

  it('refuses permissions from another origin or when no origin is known', () => {
    const outsider = { getURL: () => 'https://example.com/' };
    expect(install().request(outsider, 'fullscreen', {})).toBe(false);
    expect(install(null).request({ getURL: () => `${ORIGIN}/` }, 'fullscreen', {})).toBe(false);
  });

  it('checks permissions against the requesting origin', () => {
    const surface = install();
    const inside = { getURL: () => `${ORIGIN}/session` };
    expect(surface.check(inside, 'fullscreen', ORIGIN)).toBe(true);
    expect(surface.check(inside, 'notifications', ORIGIN)).toBe(false);
    expect(surface.check(inside, 'fullscreen', 'https://example.com')).toBe(false);
    expect(surface.check(null, 'fullscreen', '')).toBe(false);
  });

  it('permits only explicit audio capture from the trusted main frame', () => {
    const surface = install();
    const inside = { getURL: () => ORIGIN };
    const details = { requestingUrl: ORIGIN, isMainFrame: true, mediaTypes: ['audio'] };
    expect(surface.request(inside, 'media', details)).toBe(true);
    for (const mediaTypes of [[], ['video'], ['audio', 'video'], undefined]) {
      expect(surface.request(inside, 'media', { ...details, mediaTypes })).toBe(false);
    }
    expect(surface.request(inside, 'media', { ...details, isMainFrame: false })).toBe(false);
    expect(
      surface.request(inside, 'media', { ...details, requestingUrl: 'https://foreign.test' })
    ).toBe(false);
    expect(surface.request({ getURL: () => 'https://foreign.test' }, 'media', details)).toBe(false);
    expect(install(null).request(inside, 'media', details)).toBe(false);
  });

  it('checks audio independently from camera and rejects embedded or missing contents', () => {
    const surface = install();
    const inside = { getURL: () => ORIGIN };
    const details = { isMainFrame: true, mediaType: 'audio' };
    expect(surface.check(inside, 'media', ORIGIN, details)).toBe(true);
    for (const mediaType of ['video', 'unknown', undefined]) {
      expect(surface.check(inside, 'media', ORIGIN, { ...details, mediaType })).toBe(false);
    }
    expect(surface.check(inside, 'media', ORIGIN, { ...details, isMainFrame: false })).toBe(false);
    expect(surface.check(inside, 'media', 'https://foreign.test', details)).toBe(false);
    expect(surface.check(null, 'media', ORIGIN, details)).toBe(false);
    expect(surface.check({ getURL: () => 'https://foreign.test' }, 'media', ORIGIN, details)).toBe(
      false
    );
    expect(install(null).check(inside, 'media', ORIGIN, details)).toBe(false);
  });

  it('cancels a download from another origin and allows a same-origin one', () => {
    const surface = install();
    expect(surface.download(`${ORIGIN}/files/report.pdf`)).toBe(false);
    expect(surface.download('https://example.com/report.pdf')).toBe(true);
  });
});

describe('sender guard', () => {
  function guard(
    window: { webContents: unknown } | null,
    origin: string | null = ORIGIN
  ): (event: unknown) => boolean {
    return createSenderGuard(
      () => window as never,
      () => origin
    ) as (event: unknown) => boolean;
  }

  it('accepts the main frame of the main window on the trusted origin', () => {
    const mainWindow = { webContents: {} };
    expect(
      guard(mainWindow)({
        sender: mainWindow.webContents,
        senderFrame: { parent: null, url: `${ORIGIN}/` }
      })
    ).toBe(true);
  });

  it('refuses a missing window, a different sender, a subframe and a foreign URL', () => {
    const mainWindow = { webContents: {} };
    const send = guard(mainWindow);
    expect(
      send({ sender: mainWindow.webContents, senderFrame: { parent: null, url: `${ORIGIN}/` } })
    ).toBe(true);
    expect(
      send({ sender: mainWindow.webContents, senderFrame: { parent: {}, url: `${ORIGIN}/` } })
    ).toBe(false);
    expect(
      send({
        sender: mainWindow.webContents,
        senderFrame: { parent: null, url: 'https://evil.test/' }
      })
    ).toBe(false);
    expect(send({ sender: mainWindow.webContents, senderFrame: null })).toBe(false);
    expect(send({ sender: {}, senderFrame: { parent: null, url: `${ORIGIN}/` } })).toBe(false);
    expect(guard(null)({ sender: {}, senderFrame: { parent: null, url: `${ORIGIN}/` } })).toBe(
      false
    );
  });

  it('refuses everything when no trusted origin is known', () => {
    const mainWindow = { webContents: {} };
    expect(
      guard(
        mainWindow,
        null
      )({
        sender: mainWindow.webContents,
        senderFrame: { parent: null, url: `${ORIGIN}/` }
      })
    ).toBe(false);
  });
});

describe('local owner bootstrap', () => {
  it('only brokers a proof for a trusted window main-frame request to its exact backend', async () => {
    const beforeSend = vi.fn();
    const frame = { url: ORIGIN + '/session' };
    const contents = { isDestroyed: () => false, mainFrame: frame };
    const issue = vi.fn(async () => 'opaque-child-proof');
    installLocalBootstrapBroker({ webRequest: { onBeforeSendHeaders: beforeSend } } as never, {
      origin: () => ORIGIN,
      trustedWindow: (candidate) => candidate === (contents as never),
      issue
    });
    const request = {
      method: 'POST',
      resourceType: 'xhr',
      frame,
      webContents: contents,
      initiatorOrigin: ORIGIN,
      url: ORIGIN + '/api/v1/auth/local-host',
      requestHeaders: { 'x-keeco-local-bootstrap': '1' }
    };
    const handle = beforeSend.mock.calls[0]![1];
    for (const delta of [
      { url: 'http://127.0.0.1:4444/api/v1/auth/local-host' },
      { url: ORIGIN + '/api/v1/auth/local-other' },
      { method: 'GET' },
      { resourceType: 'mainFrame' },
      { initiatorOrigin: 'https://foreign.invalid' },
      { webContents: { ...contents } },
      { frame: { url: frame.url } },
      { frame: null }
    ]) {
      const result = await new Promise((done) => handle({ ...request, ...delta }, done));
      expect(result).toEqual({});
    }
    expect(issue).not.toHaveBeenCalled();
    const admitted = await new Promise((done) => handle(request, done));
    expect(admitted).toEqual({
      requestHeaders: { ...request.requestHeaders, 'x-keeco-local-proof': 'opaque-child-proof' }
    });
    expect(issue).toHaveBeenCalledTimes(1);
  });
});
