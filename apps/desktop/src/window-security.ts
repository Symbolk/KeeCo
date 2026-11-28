/**
 * Electron navigation, permission and download guards.
 *
 * The renderer is the existing KeeCo web client served by the managed backend
 * on one loopback origin. It gets no Node integration, no host paths and no
 * shell: anything that leaves that origin is refused (https links are handed to
 * the system browser explicitly, which is a user action, not a capability).
 */

import { shell, type App, type IpcMainInvokeEvent, type Session, type WebContents } from 'electron';

export type TrustedOriginProvider = () => string | null;

const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen']);

export function installWebContentsGuards(
  app: App,
  trustedOrigin: TrustedOriginProvider,
  nativeBrowser: (contents: WebContents) => boolean = () => false,
  allowWebview: (
    contents: WebContents,
    preferences: Electron.WebPreferences,
    params: Record<string, string>
  ) => boolean = () => false
): void {
  app.on('web-contents-created', (_event, contents: WebContents) => {
    if (nativeBrowser(contents)) return;
    contents.setWindowOpenHandler(({ url }) => {
      openExternally(url, trustedOrigin());
      return { action: 'deny' };
    });
    contents.on('will-attach-webview', (event, preferences, params) => {
      if (!allowWebview(contents, preferences, params)) event.preventDefault();
    });
    const guardNavigation = (event: { preventDefault(): void }, url: string): void => {
      if (sameOrigin(url, trustedOrigin())) return;
      event.preventDefault();
      openExternally(url, trustedOrigin());
    };
    contents.on('will-navigate', (event, url) => guardNavigation(event, url));
    // A server redirect is a second navigation decision: `will-navigate` only
    // saw the same-origin URL that asked for it. Without this handler an open
    // redirect in the served origin would carry the renderer to another site.
    // Main frame only: a redirected subframe is not the renderer leaving the
    // trusted origin, and opening its target externally would be a surprise.
    contents.on('will-redirect', (event, url, _isInPlace, isMainFrame) => {
      if (isMainFrame) guardNavigation(event, url);
    });
  });
}

export function installSessionGuards(
  session: Session,
  trustedOrigin: TrustedOriginProvider,
  allowSystemAudio: (contents: WebContents | null) => boolean = () => false
): void {
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    const origin = trustedOrigin();
    const requestingUrl = details.requestingUrl || contents.getURL();
    if (origin === null || !sameOrigin(requestingUrl, origin)) {
      callback(false);
      return;
    }
    if (permission === 'display-capture') {
      callback(details.isMainFrame === true && allowSystemAudio(contents));
      return;
    }
    if (permission === 'media') {
      // Chromium requests display capture as `media` with an empty mediaTypes
      // list before invoking the display handler. Admit that first stage only
      // for the trusted system-audio owner; the display handler still checks
      // audio+video, user activation and the exact main frame. Camera/mixed
      // getUserMedia and embedded documents remain denied.
      callback(
        details.isMainFrame === true &&
          sameOrigin(contents.getURL(), origin) &&
          'mediaTypes' in details &&
          ((details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio') ||
            (details.mediaTypes?.length === 0 && allowSystemAudio(contents)))
      );
      return;
    }
    callback(ALLOWED_PERMISSIONS.has(permission));
  });

  session.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    const origin = trustedOrigin();
    if (origin === null) return false;
    const requestingUrl = requestingOrigin || contents?.getURL() || '';
    if (!sameOrigin(requestingUrl, origin)) return false;
    if (permission === 'display-capture')
      return details.isMainFrame === true && allowSystemAudio(contents);
    if (permission === 'media') {
      return (
        details.isMainFrame === true &&
        sameOrigin(contents?.getURL() ?? '', origin) &&
        details.mediaType === 'audio'
      );
    }
    return ALLOWED_PERMISSIONS.has(permission);
  });

  session.on('will-download', (event, item) => {
    const origin = trustedOrigin();
    if (origin === null || !sameOrigin(item.getURL(), origin)) {
      event.preventDefault();
    }
  });
}

/** Attach the one-use child-issued proof inside the Electron network stack.
 * No renderer IPC method, URL, storage or page script receives the secret. */
export function installLocalBootstrapBroker(
  session: Session,
  host: {
    origin: TrustedOriginProvider;
    trustedWindow(contents: WebContents): boolean;
    issue(): Promise<string>;
  }
): void {
  session.webRequest.onBeforeSendHeaders(
    { urls: ['http://127.0.0.1/api/v1/auth/local-*'] },
    (details, done) => {
      const { frame, webContents } = details;
      const origin = host.origin();
      if (
        !origin ||
        details.method !== 'POST' ||
        details.resourceType !== 'xhr' ||
        !sameOrigin(details.url, origin) ||
        !['/api/v1/auth/local-host', '/api/v1/auth/local-default'].includes(
          new URL(details.url).pathname
        ) ||
        !webContents ||
        webContents.isDestroyed() ||
        !host.trustedWindow(webContents) ||
        !frame ||
        frame !== webContents.mainFrame ||
        !sameOrigin(frame.url, origin) ||
        details.initiatorOrigin !== origin
      ) {
        done({});
        return;
      }
      void host.issue().then(
        (proof) =>
          done({ requestHeaders: { ...details.requestHeaders, 'x-keeco-local-proof': proof } }),
        () => done({}) // HTTP reports the normal, recoverable authorization failure.
      );
    }
  );
}

/** IPC only from the main frame of the main window, on the trusted origin. */
export function createSenderGuard(
  getWindow: () => { webContents: WebContents } | null,
  trustedOrigin: TrustedOriginProvider
): (event: IpcMainInvokeEvent) => boolean {
  return (event) => {
    const window = getWindow();
    if (window === null || event.sender !== window.webContents) return false;
    const frame = event.senderFrame;
    if (frame === null) return false;
    if (frame.parent !== null) return false;
    return sameOrigin(frame.url, trustedOrigin());
  };
}

export function sameOrigin(candidate: string, origin: string | null): boolean {
  if (origin === null) return false;
  try {
    const left = new URL(candidate);
    const right = new URL(origin);
    return left.protocol === right.protocol && left.host === right.host;
  } catch {
    return false;
  }
}

/** Only http(s) leaves via the system browser; everything else is dropped. */
function openExternally(url: string, trustedOrigin: string | null): void {
  if (sameOrigin(url, trustedOrigin)) return;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
  void shell.openExternal(parsed.toString()).catch(() => undefined);
}
