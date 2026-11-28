import type { WebContents } from 'electron';

type Params = Record<string, unknown>;
interface Cookie {
  name: string;
  value: string;
  url?: string;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  expires?: number;
  sameSite?: string;
}
interface CommandParams extends Params {
  targetId?: string;
  sessionId?: string;
  url?: string;
  cookies?: Cookie[];
  autoAttach?: boolean;
}
interface Message {
  id: number;
  method: string;
  params?: CommandParams;
  sessionId?: string;
}
interface TargetInfo extends Params {
  targetId: string;
  browserContextId: string;
}
type Target = { contents: WebContents; info: TargetInfo; sessionId: string; children: Set<string> };

/** A resource-scoped browser CDP facade over Electron's guest debuggers.
 * No remote-debugging port, shell target, or other resource is exposed. */
export class NativeBrowserCdp {
  private readonly targets = new Map<string, Target>();
  private autoAttach = false;
  private sequence = 0;
  private readonly browserSessions = new Set<string>();
  private readonly injected = new Map<number, number>();
  private readonly childParents = new Map<string, string>();
  private pendingParent: string | undefined;
  private attachQueue: Promise<unknown> = Promise.resolve();
  private output: ((message: Params) => void) | undefined;

  constructor(
    private readonly host: {
      create(url: string): Promise<WebContents>;
      close(contents: WebContents): void;
      select(contents: WebContents): void;
      focus(contents: WebContents): Promise<void>;
      disconnected(): void;
      downloads(params: Params): void;
    }
  ) {}

  connect(output: (message: Params) => void) {
    this.output = output;
  }
  emit(message: Params) {
    this.output?.(message);
  }
  injecting(contents: WebContents): boolean {
    return this.injected.has(contents.id);
  }

  async add(contents: WebContents, openerId?: string): Promise<string> {
    contents.debugger.attach('1.3');
    const { targetInfo } = await contents.debugger.sendCommand('Target.getTargetInfo');
    const target: Target = {
      contents,
      info: { ...targetInfo, type: 'page', ...(openerId ? { openerId } : {}) },
      sessionId: `keeco-page-${++this.sequence}`,
      children: new Set()
    };
    this.targets.set(target.info.targetId, target);
    contents.debugger.on('message', (_event, method, params, sessionId) => {
      if (method === 'Target.attachedToTarget') target.children.add(params.sessionId);
      if (method === 'Target.detachedFromTarget') target.children.delete(params.sessionId);
      if (
        method === 'Target.attachedToTarget' &&
        this.pendingParent &&
        params.targetInfo.targetId === target.info.targetId
      )
        this.childParents.set(params.sessionId, this.pendingParent);
      const parent = this.childParents.get(params.sessionId);
      if (
        parent &&
        (method === 'Target.attachedToTarget' || method === 'Target.detachedFromTarget')
      ) {
        this.emit({ method, params, sessionId: parent });
        if (method === 'Target.detachedFromTarget') this.childParents.delete(params.sessionId);
        return;
      }
      this.emit({ method, params, sessionId: sessionId || target.sessionId });
    });
    contents.debugger.on('detach', () => {
      this.targets.delete(target.info.targetId);
      this.emit({
        method: 'Target.detachedFromTarget',
        params: { sessionId: target.sessionId, targetId: target.info.targetId }
      });
      setImmediate(() => {
        if (!contents.isDestroyed()) this.host.disconnected();
      });
    });
    if (this.autoAttach) this.announce(target);
    return target.info.targetId;
  }

  private announce(target: Target) {
    this.emit({
      method: 'Target.attachedToTarget',
      params: {
        sessionId: target.sessionId,
        targetInfo: { ...target.info, attached: true },
        waitingForDebugger: false
      }
    });
  }

  async dispatch(message: Message): Promise<void> {
    const { id, method, params = {}, sessionId } = message;
    try {
      const result = await this.command(method, params, sessionId);
      this.emit({ id, ...(sessionId ? { sessionId } : {}), result });
    } catch (error) {
      this.emit({
        id,
        ...(sessionId ? { sessionId } : {}),
        error: {
          code: -32000,
          message: error instanceof Error ? error.message : 'native_browser_command_failed'
        }
      });
    }
  }

  async command(method: string, params: CommandParams, sessionId?: string): Promise<unknown> {
    const browserSession = sessionId && this.browserSessions.has(sessionId);
    const target =
      sessionId && !browserSession
        ? [...this.targets.values()].find(
            (entry) => entry.sessionId === sessionId || entry.children.has(sessionId)
          )
        : this.targets.values().next().value;
    if (!target) throw Error('native_browser_target_closed');
    if (!sessionId || browserSession) {
      switch (method) {
        case 'Browser.getVersion':
          return target.contents.debugger.sendCommand(method);
        case 'Target.attachToBrowserTarget': {
          const sessionId = `keeco-browser-${++this.sequence}`;
          this.browserSessions.add(sessionId);
          return { sessionId };
        }
        case 'Target.setAutoAttach':
          if (params.autoAttach && !this.autoAttach) {
            this.autoAttach = true;
            for (const entry of this.targets.values()) this.announce(entry);
          }
          return {};
        case 'Target.getTargetInfo':
          return { targetInfo: target.info };
        case 'Target.getTargets':
          return { targetInfos: [...this.targets.values()].map((entry) => entry.info) };
        case 'Target.getBrowserContexts':
          return { browserContextIds: [] };
        case 'Target.createTarget': {
          const contents = await this.host.create(params.url || 'about:blank');
          return {
            targetId: [...this.targets.values()].find((entry) => entry.contents === contents)?.info
              .targetId
          };
        }
        case 'Target.closeTarget': {
          const owned = this.targets.get(params.targetId ?? '');
          if (!owned) throw Error('native_browser_target_unknown');
          this.host.close(owned.contents);
          return { success: true };
        }
        case 'Target.activateTarget': {
          const owned = this.targets.get(params.targetId ?? '');
          if (!owned) throw Error('native_browser_target_unknown');
          this.host.select(owned.contents);
          return {};
        }
        case 'Target.attachToTarget': {
          const owned = this.targets.get(params.targetId ?? '');
          if (!owned) throw Error('native_browser_target_unknown');
          const attached = this.attachQueue.then(async () => {
            this.pendingParent = sessionId;
            try {
              const result = await owned.contents.debugger.sendCommand(method, params);
              owned.children.add(result.sessionId);
              return result;
            } finally {
              this.pendingParent = undefined;
            }
          });
          this.attachQueue = attached.catch(() => {});
          return attached;
        }
        case 'Target.detachFromTarget': {
          const owned = [...this.targets.values()].find((entry) =>
            entry.children.has(params.sessionId ?? '')
          );
          if (!owned) return {};
          return owned.contents.debugger.sendCommand(method, params);
        }
        case 'Browser.setDownloadBehavior':
          this.host.downloads(params);
          return {};
        case 'Storage.getCookies':
          return {
            cookies: (await target.contents.session.cookies.get({})).map((cookie) => ({
              ...cookie,
              expires: cookie.expirationDate ?? -1,
              size: cookie.name.length + cookie.value.length,
              sameSite:
                cookie.sameSite === 'strict' ? 'Strict' : cookie.sameSite === 'lax' ? 'Lax' : 'None'
            }))
          };
        case 'Storage.setCookies':
          for (const cookie of params.cookies ?? [])
            await target.contents.session.cookies.set({
              url:
                cookie.url ??
                `${cookie.secure ? 'https' : 'http'}://${cookie.domain?.replace(/^\./, '')}${cookie.path || '/'}`,
              name: cookie.name,
              value: cookie.value,
              ...(cookie.domain ? { domain: cookie.domain } : {}),
              path: cookie.path || '/',
              secure: cookie.secure ?? false,
              httpOnly: cookie.httpOnly ?? false,
              ...((cookie.expires ?? 0) > 0 ? { expirationDate: cookie.expires } : {}),
              sameSite:
                cookie.sameSite === 'Strict'
                  ? 'strict'
                  : cookie.sameSite === 'None'
                    ? 'no_restriction'
                    : 'lax'
            });
          return {};
        case 'Storage.clearCookies':
          await target.contents.session.clearStorageData({ storages: ['cookies'] });
          return {};
        case 'Browser.grantPermissions':
        case 'Browser.resetPermissions':
          return target.contents.debugger.sendCommand(method, {
            ...params,
            browserContextId: target.info.browserContextId
          });
        default:
          throw Error(`native_browser_root_command_denied: ${method}`);
      }
    }
    // Chromium's Page.reload on an embedded webview can reload the outer
    // embedder. Keep navigation explicitly scoped to the owned guest.
    if (method === 'Page.reload') {
      if (params.ignoreCache) target.contents.reloadIgnoringCache();
      else target.contents.reload();
      return {};
    }
    // Target attachment cannot be used to escape this resource through a page session.
    if (method.startsWith('Target.') && params.targetId && !this.targets.has(params.targetId))
      throw Error('native_browser_target_unknown');
    if (method === 'Target.getTargets')
      return { targetInfos: [...this.targets.values()].map((entry) => entry.info) };
    if (/^(Browser|Storage)\./.test(method) || /^Target\.(create|dispose|expose)/.test(method))
      throw Error('native_browser_page_command_denied');
    if (method.startsWith('Input.')) {
      this.injected.set(target.contents.id, (this.injected.get(target.contents.id) ?? 0) + 1);
    }
    try {
      // Focusing webContents alone does not update the embedder's focused
      // frame after clicking a shell control. Focus the actual webview first.
      if (method.startsWith('Input.')) await this.host.focus(target.contents);
      return await target.contents.debugger.sendCommand(
        method,
        params,
        sessionId === target.sessionId ? undefined : sessionId
      );
    } finally {
      if (method.startsWith('Input.')) {
        const remaining = (this.injected.get(target.contents.id) ?? 1) - 1;
        if (remaining) this.injected.set(target.contents.id, remaining);
        else this.injected.delete(target.contents.id);
      }
    }
  }

  targetId(contents: WebContents): string | undefined {
    return [...this.targets.values()].find((entry) => entry.contents === contents)?.info.targetId;
  }

  select(targetId: string): void {
    const target = this.targets.get(targetId);
    if (!target) throw Error('native_browser_target_unknown');
    this.host.select(target.contents);
  }
}
