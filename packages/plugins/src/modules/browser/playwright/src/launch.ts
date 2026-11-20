/**
 * Isolated browser launch (WP05, design §10.1) — one resource, one browser
 * process, one dedicated profile and download staging directory.
 *
 * The resource identity dictates every path: profiles/<resourceId>,
 * downloads/<resourceId> under the operator-configured root. Nothing from a
 * model or client ever reaches the command line — the launch arguments are
 * fixed here and the Chromium build comes from the pinned Playwright install.
 * Attaching to a host-registered browser is a separate path (attach.ts, §10.3).
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright';
import { EgressPolicy, type DevServiceMapping } from './egress.js';

/** Fixed launch configuration; the only place browser args are decided. */
export interface LaunchOptions {
  readonly allowPublicNetwork?: boolean;
  /** Root for per-resource profiles and download staging. */
  readonly rootDir: string;
  readonly headless?: boolean;
  readonly viewport?: { width: number; height: number };
  /** Explicit project dev-service ports allowed on loopback (§10.1). */
  readonly devServices?: readonly DevServiceMapping[];
  /** Browser close grace before SIGKILL-equivalent context destruction. */
  readonly closeTimeoutMs?: number;
}

/**
 * One live driver session's process-facing surface — what the provider keeps
 * per resource. Isolated launches (below) and host-registered attaches
 * (attach.ts) both satisfy this; their dispose semantics differ and are the
 * whole point of the split: an isolated session OWNS its browser process and
 * profile, an attached session owns neither and only disconnects.
 */
export interface BrowserSession {
  readonly resourceId: string;
  readonly activationId: string;
  readonly context: BrowserContext;
  readonly page: Page;
  dispose(): Promise<{ cleanedUp: boolean; leftovers: Array<{ kind: string; ref: string }> }>;
}

export interface LaunchedSession extends BrowserSession {
  /** First page of the persistent context (the initial tab). */
  readonly profileDir: string;
  readonly downloadsDir: string;
  readonly egress: EgressPolicy;
}

const CHROMIUM_LAUNCH_ARGS: readonly string[] = [
  // Deterministic automation surface: no first-run, no session-restore,
  // no background networking beyond the page's own requests.
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-default-apps',
  '--disable-extensions',
  '--disable-features:Translate,MediaRouter,AcceptCHFrame',
  '--no-first-run',
  '--disable-session-crashed-bubble',
  '--disable-popup-blocking'
];

/**
 * Launch the isolated browser for one activation. The session registry keyed
 * by activation identity is kept by the provider, not here — this function
 * only creates and owns one session's lifetime.
 */
export async function launchIsolatedBrowser(input: {
  resourceId: string;
  activationId: string;
  options: LaunchOptions;
  signal?: AbortSignal;
}): Promise<LaunchedSession> {
  input.signal?.throwIfAborted();
  const profileDir = join(input.options.rootDir, 'profiles', input.resourceId);
  const downloadsDir = join(input.options.rootDir, 'downloads', input.resourceId);
  const egress = new EgressPolicy({
    ...(input.options.devServices === undefined ? {} : { devServices: input.options.devServices }),
    ...(input.options.allowPublicNetwork === undefined
      ? {}
      : { allowPublicNetwork: input.options.allowPublicNetwork })
  });

  const context = await chromium.launchPersistentContext(profileDir, {
    headless: input.options.headless ?? true,
    ...(input.options.allowPublicNetwork === false ? { serviceWorkers: 'block' as const } : {}),
    acceptDownloads: true,
    viewport: input.options.viewport ?? { width: 1280, height: 800 },
    downloadsPath: downloadsDir,
    args: [
      ...CHROMIUM_LAUNCH_ARGS,
      ...(input.options.allowPublicNetwork === false
        ? ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp']
        : [])
    ],
    timeout: input.options.closeTimeoutMs ?? 30_000
  });
  try {
    await egress.install(context);
  } catch (error) {
    await context.close().catch(() => undefined);
    throw error;
  }
  const page = context.pages()[0] ?? (await context.newPage());

  const session: LaunchedSession = {
    resourceId: input.resourceId,
    activationId: input.activationId,
    context,
    page,
    profileDir,
    downloadsDir,
    egress,
    async dispose() {
      const leftovers: Array<{ kind: string; ref: string }> = [];
      let cleanedUp = true;
      try {
        await context.close({ reason: 'keeco-resource-close' });
      } catch {
        cleanedUp = false;
        leftovers.push({ kind: 'process', ref: `browser:${input.resourceId}` });
      }
      for (const dir of [downloadsDir, profileDir]) {
        try {
          await rm(dir, { recursive: true, force: true, maxRetries: 2 });
        } catch {
          cleanedUp = false;
          leftovers.push({ kind: 'profile', ref: dir });
        }
      }
      return { cleanedUp, leftovers };
    }
  };
  return session;
}

/** Fresh scratch directory helper for upload staging outside any profile. */
export async function newUploadStagingDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'keeco-browser-upload-'));
}
