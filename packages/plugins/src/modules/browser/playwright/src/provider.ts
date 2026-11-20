/**
 * Playwright provider (WP05) — implements the WP02 Provider port for the
 * browser family on an isolated, pinned Chromium.
 *
 * Session model: one live browser session per resource. `open` on a resource
 * that already has a session is a RESTART (generation+1 upstream): the old
 * session is disposed first, so its element refs and revisions die with it.
 * Envelope validation at act/observe time checks the binding's activation
 * generation against the generation the service recorded after provision —
 * an envelope from a replaced activation refuses as a replaced target, and
 * stale element refs fail resolution organically anyway (A06).
 *
 * Attach mode (§10.3, WP09): `launchMode: 'attach'` connects to a
 * HOST-REGISTERED CDP endpoint (config), creates one owned tab in that
 * browser, and never egress-filters or traces the shared context. Closing an
 * attached session detaches (our tab + disconnect); the user's browser
 * process and their other tabs survive (A16).
 */

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { arch as osArch, platform as osPlatform } from 'node:os';
import { join } from 'node:path';
import { chromium, type CDPSession, type Download, type Locator } from 'playwright';
import { newEntityId } from '@keeco/ids';
import {
  BROWSER_FRAME_MAX_EDGE_PX,
  browserViewportSchema,
  type BrowserViewport,
  interactionError,
  PROTOCOL_MAJOR,
  PROTOCOL_MINOR,
  semanticActionKindSchema,
  type ActionReceipt,
  type CloseReceipt,
  type Observation,
  type ProviderCapabilities,
  type ResourceBinding,
  type WaitRequest
} from '@keeco/interaction-contracts';
import type {
  BrowserDriverProvider,
  DownloadOutcome,
  ObserveRequest,
  OwnedAttachmentPort,
  TrustedExecutionEnvelope,
  TrustedResourceSpec,
  ValidatedAction,
  WaitResult
} from '@keeco/interaction-runtime';
import { buildObservation } from './observe.js';
import { executeAction, executeWait, locateElement } from './actions.js';
import { attachRegisteredBrowser, resolveAttachEndpoint, type AttachOptions } from './attach.js';
import { launchIsolatedBrowser, type BrowserSession, type LaunchOptions } from './launch.js';
import { TargetRegistry } from './targets.js';
import { DiagnosticsCollector } from './diagnostics.js';
import { stageDownload, stageUpload } from './files.js';
import { startScreencast, type ScreencastCapture, type ScreencastHandle } from './screencast.js';

export const PLAYWRIGHT_PROVIDER_ID = 'playwright';
const FALLBACK_PROVIDER_VERSION = '1.64.0';
const READ_BUDGET_CHARS = 24_000;

/** The pinned driver version this build actually linked (not `latest`). */
export function pinnedPlaywrightVersion(): string {
  try {
    const require = createRequire(import.meta.url);
    const pkg = require('playwright/package.json') as { version?: string };
    if (pkg.version && /^\d+\.\d+\.\d+/.test(pkg.version)) return pkg.version;
  } catch {
    // Fall through to the recorded pin.
  }
  return FALLBACK_PROVIDER_VERSION;
}

export interface PlaywrightProviderOptions {
  readonly launch: LaunchOptions;
  readonly attachments: OwnedAttachmentPort;
  /** Host-registered attach endpoints (§10.3); empty/omitted = attach off. */
  readonly attach?: AttachOptions;
}

interface DriverSession {
  readonly session: BrowserSession;
  readonly registry: TargetRegistry;
  readonly diagnostics: DiagnosticsCollector;
  /** Activation binding the service recorded after provision. */
  binding: { activationId: string; generation: number } | null;
  /** Revision of the last successful observation for this session. */
  lastObservationRevision: number;
  readonly downloadQueue: Download[];
  viewportCdp?: CDPSession;
  screencast?: ScreencastHandle;
  viewport?: BrowserViewport;
}

/** Live-session lifecycle the frame source subscribes to (§12.1). */
export type SessionChange = { resourceId: string; kind: 'started' | 'stopped' };

export class PlaywrightProvider implements BrowserDriverProvider {
  private readonly sessions = new Map<string, DriverSession>();
  private readonly described: Omit<ProviderCapabilities, 'available' | 'availabilityReason'>;
  private readonly sessionListeners = new Set<(change: SessionChange) => void>();

  constructor(private readonly options: PlaywrightProviderOptions) {
    this.described = {
      protocolVersion: { major: PROTOCOL_MAJOR, minor: PROTOCOL_MINOR },
      providerId: PLAYWRIGHT_PROVIDER_ID,
      providerVersion: pinnedPlaywrightVersion(),
      surfaceKinds: ['web'],
      observationModes: ['dom', 'image'],
      actions: [...semanticActionKindSchema.options],
      executionModes: ['foreground'],
      backgroundActions: [],
      viewTransports: ['cdp-screencast'],
      fileTransfer: { download: true, upload: true },
      inputModalities: ['mouse', 'keyboard'],
      platform: {
        os: osPlatform() === 'darwin' ? 'macos' : osPlatform() === 'win32' ? 'windows' : 'linux',
        arch: osArch() === 'arm64' ? 'arm64' : 'x64'
      },
      // An owned headless browser needs no OS permission grants.
      permissionStates: [{ permission: 'screen_capture', state: 'not_applicable' }]
    };
  }

  describe(): Promise<ProviderCapabilities> {
    const available = existsSync(chromium.executablePath());
    return Promise.resolve({
      ...this.described,
      available,
      ...(available
        ? {}
        : { availabilityReason: '浏览器运行环境尚未安装，请在当前主机安装 Chromium 后重试。' })
    });
  }

  async open(
    spec: TrustedResourceSpec,
    signal: AbortSignal
  ): Promise<{ binding: ResourceBinding; handleRef: string }> {
    if (spec.providerId !== PLAYWRIGHT_PROVIDER_ID)
      throw new Error(
        `capability_unavailable: this provider serves ${PLAYWRIGHT_PROVIDER_ID}, not ${spec.providerId}`
      );
    if (spec.kind !== 'browser')
      throw new Error('capability_unavailable: this provider serves browser resources only');
    if (spec.providerVersion !== pinnedPlaywrightVersion())
      throw new Error(
        `capability_unavailable: pinned ${pinnedPlaywrightVersion()} does not match requested ${spec.providerVersion}`
      );
    // Restart semantics: an existing session for this resource dies first.
    // The map entry goes BEFORE dispose so the page-close event the disposal
    // itself fires is swallowed by the sessionGone guard below (one stopped
    // emission, one teardown — not two).
    const existing = this.sessions.get(spec.resourceId);
    if (existing) {
      this.sessions.delete(spec.resourceId);
      await existing.session.dispose();
      existing.registry.dispose();
      this.emitSessionChange({ resourceId: spec.resourceId, kind: 'stopped' });
    }
    let session: BrowserSession;
    let handleRef: string;
    let diagnosticsScope: { onlyPage?: import('playwright').Page } | undefined;
    if (spec.launchMode === 'attach') {
      // §10.3 + WP12 step 1: host-registered or enterprise-overlay endpoints
      // — the server resolved either into this trusted spec, and a ref is all
      // anyone upstream can quote. An enterprise spec carries the URL the
      // service looked up at open (membership was the entitlement there);
      // otherwise the config registry resolves the ref as before.
      const endpoint =
        spec.attachEndpointUrl !== undefined
          ? { ref: spec.attachEndpointRef ?? '', url: spec.attachEndpointUrl }
          : resolveAttachEndpoint(spec.attachEndpointRef ?? '', this.options.attach?.endpoints);
      if (!endpoint)
        throw new Error(
          `capability_unavailable: attach endpoint ref not registered on this host: ${spec.attachEndpointRef ?? '(none)'}`
        );
      session = await attachRegisteredBrowser({
        resourceId: spec.resourceId,
        activationId: newEntityId(),
        endpoint,
        signal,
        timeoutMs:
          this.options.attach?.connectTimeoutMs ?? this.options.launch.closeTimeoutMs ?? 30_000
      });
      handleRef = `playwright-attach:${spec.resourceId}`;
      diagnosticsScope = { onlyPage: session.page };
    } else {
      session = await launchIsolatedBrowser({
        resourceId: spec.resourceId,
        activationId: newEntityId(),
        options: this.options.launch,
        signal
      });
      handleRef = `playwright:${spec.resourceId}`;
    }
    const registry = new TargetRegistry(session.page);
    const diagnostics = new DiagnosticsCollector(session.context, diagnosticsScope);
    const driver: DriverSession = {
      session,
      registry,
      diagnostics,
      binding: null,
      lastObservationRevision: 0,
      downloadQueue: []
    };
    session.context.on('download', (download) => {
      // Attached sessions share the user's context: queue only downloads
      // belonging to the tab this resource created (their tabs are not ours).
      if (diagnosticsScope && download.page() !== diagnosticsScope.onlyPage) return;
      driver.downloadQueue.push(download);
    });
    // Unexpected-death wiring (WP09 step 3): when OUR tab is closed or the
    // browser/context under it vanishes, the session dies NOW — element refs
    // and revisions are invalid (A06), the frame source hears 'stopped', and
    // every later call refuses honestly instead of driving a dead target.
    // Normal close()/restart paths delete the map entry first, so this guard
    // never double-emits on our own disposal.
    const sessionGone = (): void => {
      if (this.sessions.get(spec.resourceId) !== driver) return;
      this.sessions.delete(spec.resourceId);
      driver.registry.dispose();
      this.emitSessionChange({ resourceId: spec.resourceId, kind: 'stopped' });
      // Best-effort teardown of our side only: for an attached session this is
      // at most a page.close no-op plus the CDP disconnect; the host browser,
      // profile and the user's tabs are never touched by this path.
      void driver.session.dispose().catch(() => undefined);
    };
    session.page.on('close', sessionGone);
    session.context.on('close', sessionGone);
    this.sessions.set(spec.resourceId, driver);
    this.emitSessionChange({ resourceId: spec.resourceId, kind: 'started' });
    // The store owns the authoritative binding; this schema-valid placeholder
    // is replaced by noteBinding the moment provision records the activation.
    return {
      binding: {
        resourceId: spec.resourceId,
        activationId: newEntityId(),
        generation: 1,
        nodeId: spec.nodeId,
        providerId: spec.providerId,
        providerVersion: spec.providerVersion
      },
      handleRef
    };
  }

  /** Host-registered attach refs (§10.3); models quote these, never URLs. */
  registeredAttachRefs(): string[] {
    return (this.options.attach?.endpoints ?? []).map((endpoint) => endpoint.ref);
  }

  noteBinding(resourceId: string, binding: { activationId: string; generation: number }): void {
    const driver = this.sessions.get(resourceId);
    if (driver) driver.binding = { ...binding };
  }

  surfaceRevision(resourceId: string): number | null {
    const driver = this.sessions.get(resourceId);
    // The registry revision moves on every DOM/navigation change — it is the
    // live transform revision; the last-observation revision lags it by design.
    return driver ? driver.registry.revision : null;
  }

  async observe(
    binding: ResourceBinding,
    request: ObserveRequest,
    envelope: TrustedExecutionEnvelope,
    signal: AbortSignal
  ): Promise<Observation> {
    const driver = this.requireSession(binding);
    this.checkBinding(driver, envelope);
    signal.throwIfAborted();
    const observation = await buildObservation({
      page: driver.session.page,
      registry: driver.registry,
      request,
      envelope,
      deps: { attachments: this.options.attachments }
    });
    driver.lastObservationRevision = observation.revision;
    return observation;
  }

  async act(
    validated: ValidatedAction,
    envelope: TrustedExecutionEnvelope,
    signal: AbortSignal
  ): Promise<ActionReceipt> {
    // Pre-flight refusals are receipts, not throws: the action never reached
    // a browser, so the effect is honestly 'none' and the operation settles
    // through the ledger. A THROWN error stays reserved for the crash window
    // the recovery scan owns (A09) — mid-execution driver failures inside
    // executeAction already return outcomes instead of throwing.
    const driver = this.sessions.get(envelope.binding.resourceId);
    if (!driver)
      return refusedReceipt(
        envelope.operationId,
        'target_changed',
        `no live browser session for resource ${envelope.binding.resourceId} — the tab was closed or the host browser went away; re-open the resource`
      );
    if (
      driver.binding &&
      (driver.binding.activationId !== envelope.binding.activationId ||
        driver.binding.generation !== envelope.binding.generation)
    )
      return refusedReceipt(
        envelope.operationId,
        'target_changed',
        'binding belongs to a replaced activation; reobserve on the new one'
      );
    if (
      envelope.expected !== undefined &&
      envelope.expected.revision !== driver.lastObservationRevision
    ) {
      return refusedReceipt(
        envelope.operationId,
        'observation_stale',
        'a newer observation exists; reobserve'
      );
    }
    const outcome = await executeAction({
      registry: driver.registry,
      action: validated.action,
      operationId: envelope.operationId,
      currentObservationRevision: driver.lastObservationRevision,
      signal
    });
    if ('receipt' in outcome) return outcome.receipt;
    return {
      operationId: envelope.operationId,
      execution: 'rejected',
      effect: outcome.effectHappened ? 'possible' : 'none',
      verification: 'not_checked',
      attachmentIds: [],
      errorCode: outcome.error.code,
      errorDetail: outcome.error.message
    };
  }

  async wait(
    binding: ResourceBinding,
    request: WaitRequest,
    envelope: TrustedExecutionEnvelope,
    _signal: AbortSignal
  ): Promise<WaitResult> {
    const driver = this.requireSession(binding);
    this.checkBinding(driver, envelope);
    return executeWait(driver.session.page, request, {
      networkQuiet: () => driver.diagnostics.inflight(),
      locate: async () => {
        if (!request.target) return null;
        const resolution = driver.registry.resolve(request.target, driver.lastObservationRevision);
        if (!resolution.resolved) return null;
        return resolution.surface.frame
          .getByRole(resolution.element.descriptor.role as Parameters<Locator['getByRole']>[0])
          .first();
      }
    });
  }

  async navigate(
    binding: ResourceBinding,
    url: string,
    options?: { timeoutMs?: number }
  ): Promise<{ url: string; revision: number }> {
    const driver = this.requireSession(binding);
    const response = await driver.session.page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: options?.timeoutMs ?? 30_000
    });
    // Blocked navigations abort with net::ERR_BLOCKED_BY_CLIENT — surface the
    // egress refusal instead of pretending the page loaded.
    if (response === null) {
      const finalUrl = driver.session.page.url();
      if (finalUrl !== url && finalUrl.startsWith('about:'))
        throw new Error(
          'capability_unavailable: navigation blocked by the egress policy for this resource'
        );
    }
    return { url: driver.session.page.url(), revision: driver.registry.revision };
  }

  async resizeViewport(binding: ResourceBinding, requested: BrowserViewport): Promise<void> {
    const viewport = browserViewportSchema.parse(requested);
    const driver = this.requireSession(binding);
    if (
      driver.viewport &&
      Object.keys(viewport).every(
        (key) =>
          viewport[key as keyof BrowserViewport] === driver.viewport?.[key as keyof BrowserViewport]
      )
    )
      return;
    const page = driver.session.page;
    driver.viewportCdp ??= await page.context().newCDPSession(page);
    // Invalidate old click coordinates before changing the layout, including failure paths.
    driver.registry.noteViewportChanged();
    delete driver.viewport;
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await driver.viewportCdp.send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: Math.min(
        viewport.deviceScaleFactor,
        BROWSER_FRAME_MAX_EDGE_PX / Math.max(viewport.width, viewport.height)
      ),
      mobile: false
    });
    driver.viewport = viewport;
    driver.registry.noteViewportChanged();
    await driver.screencast?.refresh?.();
  }

  async navigationInfo(binding: ResourceBinding) {
    const page = this.requireSession(binding).session.page;
    const cdp = await page.context().newCDPSession(page);
    try {
      const history = await cdp.send('Page.getNavigationHistory');
      return {
        url: page.url(),
        title: await page.title(),
        canGoBack: history.currentIndex > 0,
        canGoForward: history.currentIndex < history.entries.length - 1
      };
    } finally {
      await cdp.detach();
    }
  }

  async navigateHistory(binding: ResourceBinding, command: 'back' | 'forward' | 'reload') {
    const page = this.requireSession(binding).session.page;
    const options = { waitUntil: 'domcontentloaded' as const, timeout: 30_000 };
    if (command === 'back') await page.goBack(options);
    else if (command === 'forward') await page.goForward(options);
    else await page.reload(options);
  }

  async tabs(
    binding: ResourceBinding
  ): Promise<Array<{ targetRef: string; url: string; title: string }>> {
    const driver = this.requireSession(binding);
    driver.registry.snapshotFrames();
    const tabs: Array<{ targetRef: string; url: string; title: string }> = [];
    for (const surface of driver.registry.listSurfaces()) {
      if (surface.frame !== surface.page.mainFrame()) continue;
      const url = surface.frame.url();
      if (url === 'about:blank' && tabs.length > 0) continue;
      tabs.push({
        targetRef: `frame:${surface.frameToken}`,
        url: url.slice(0, 2_048),
        title: (await surface.frame.title().catch(() => '')).slice(0, 200)
      });
    }
    return tabs;
  }

  async read(
    binding: ResourceBinding,
    _envelope: TrustedExecutionEnvelope,
    budgetChars = READ_BUDGET_CHARS
  ): Promise<{ text: string; truncated: boolean; revision: number }> {
    const driver = this.requireSession(binding);
    const snapshot = await driver.session.page.locator('body').ariaSnapshot();
    return {
      text: snapshot.slice(0, budgetChars),
      truncated: snapshot.length > budgetChars,
      revision: driver.registry.revision
    };
  }

  async collectDeliveries(
    binding: ResourceBinding,
    envelope: TrustedExecutionEnvelope
  ): Promise<DownloadOutcome[]> {
    const driver = this.requireSession(binding);
    // A click that started a download can settle its event just after the
    // action receipt: give an empty queue a short bounded grace for the
    // in-flight event, then report exactly what exists — never block long.
    if (driver.downloadQueue.length === 0) await graceForFirstDownload(driver, 250);
    const results: DownloadOutcome[] = [];
    const keep: Download[] = [];
    // stageDownload bounded-waits for settle and refuses pending downloads —
    // an incomplete download is never delivered as an artifact (A13).
    for (const download of driver.downloadQueue) {
      const outcome = await stageDownload({
        download,
        ownerSubjectId: envelope.subjectId,
        runId: envelope.runId,
        attachments: this.options.attachments
      });
      if (outcome.outcome === 'pending') {
        keep.push(download);
        continue;
      }
      results.push(outcome);
    }
    driver.downloadQueue.length = 0;
    driver.downloadQueue.push(...keep);
    return results;
  }

  async uploadFromAttachment(
    binding: ResourceBinding,
    envelope: TrustedExecutionEnvelope,
    input: { attachmentId: string; targetRef: string; observationRevision: number }
  ): Promise<void | ReturnType<typeof interactionError>> {
    const driver = this.requireSession(binding);
    this.checkBinding(driver, envelope);
    const resolution = driver.registry.resolve(
      {
        observationId: newEntityId(),
        targetRef: input.targetRef,
        revision: input.observationRevision
      },
      driver.lastObservationRevision
    );
    if (!resolution.resolved) return resolution.error;
    const located = await locateElement(resolution);
    if ('error' in located) return located.error;
    if (!('locator' in located))
      return interactionError('target_changed', 'upload target no longer resolves uniquely', false);
    const locator = located.locator;
    if (
      (await locator.getAttribute('type'))?.toLowerCase() !== 'file' ||
      !(await locator.isEnabled())
    )
      return interactionError(
        'capability_unavailable',
        'target is not an enabled file input',
        false
      );
    return stageUpload(
      {
        attachmentId: input.attachmentId,
        asSubjectId: envelope.subjectId,
        attachments: this.options.attachments
      },
      async (path) => {
        await locator.setInputFiles(path);
      }
    );
  }

  async diagnostics(binding: ResourceBinding): Promise<{ console: unknown[]; network: unknown[] }> {
    const driver = this.requireSession(binding);
    const snapshot = driver.diagnostics.snapshot();
    return { console: [...snapshot.console], network: [...snapshot.network] };
  }

  async close(binding: ResourceBinding, reason: string): Promise<CloseReceipt> {
    const driver = this.sessions.get(binding.resourceId);
    if (!driver) {
      return {
        resourceId: binding.resourceId,
        activationId: binding.activationId,
        reason: mapCloseReason(reason),
        cleanedUp: true,
        leftovers: []
      };
    }
    this.sessions.delete(binding.resourceId);
    driver.registry.dispose();
    this.emitSessionChange({ resourceId: binding.resourceId, kind: 'stopped' });
    const disposal = await driver.session.dispose();
    const closeReason: CloseReceipt['reason'] = mapCloseReason(reason);
    return {
      resourceId: binding.resourceId,
      activationId: driver.binding?.activationId ?? binding.activationId,
      reason: closeReason,
      cleanedUp: disposal.cleanedUp,
      leftovers: disposal.leftovers.map((leftover) => ({
        kind: leftover.kind === 'process' ? 'process' : 'profile',
        ref: leftover.ref.slice(0, 256),
        note: 'close leftover; resource stays quarantined until cleaned'
      }))
    };
  }

  /** Live driver sessions (diagnostics/cleanup wiring for the service). */
  sessionCount(): number {
    return this.sessions.size;
  }

  /**
   * Host-shutdown disposal: kill EVERY live session's browser process and
   * profile, regardless of resource state. Graceful process exit must not
   * leak Chromium — resource rows in the interaction store keep their open
   * state and expire through the lease TTL / recovery path (§21 semantics),
   * the same as a crash, but with no surviving processes.
   */
  async dispose(): Promise<{ disposed: number; leftovers: number }> {
    const entries = [...this.sessions.entries()];
    this.sessions.clear();
    for (const [resourceId, driver] of entries) {
      driver.registry.dispose();
      this.emitSessionChange({ resourceId, kind: 'stopped' });
    }
    let leftovers = 0;
    await Promise.all(
      entries.map(async ([, driver]) => {
        try {
          const disposal = await driver.session.dispose();
          if (!disposal.cleanedUp) leftovers += disposal.leftovers.length;
        } catch {
          leftovers += 1;
        }
      })
    );
    return { disposed: entries.length, leftovers };
  }

  /**
   * Subscribe to live-session lifecycle (start on open, stop on close or
   * restart-with-replacement). The frame source uses this to attach/detach
   * casting without touching provider internals.
   */
  onSessionChange(listener: (change: SessionChange) => void): () => void {
    this.sessionListeners.add(listener);
    return () => this.sessionListeners.delete(listener);
  }

  private emitSessionChange(change: SessionChange): void {
    for (const listener of this.sessionListeners) {
      try {
        listener(change);
      } catch {
        // A listener failure never interrupts session lifecycle.
      }
    }
  }

  /**
   * Driver-level screencast attach (§12.1 frame source). Returns null when
   * the resource has no live session — the caller decides whether to retry on
   * the next session-started event. A restart stops the returned handle via
   * the session listener contract; stopping is idempotent.
   */
  async startScreencast(
    resourceId: string,
    onCapture: (capture: ScreencastCapture) => void
  ): Promise<ScreencastHandle | null> {
    const driver = this.sessions.get(resourceId);
    if (!driver) return null;
    driver.viewportCdp ??= await driver.session.page.context().newCDPSession(driver.session.page);
    const handle = await startScreencast(
      driver.session.page,
      {
        cdpSession: driver.viewportCdp,
        surfaceRevision: () => driver.registry.revision,
        deviceScaleFactor: () => driver.viewport?.deviceScaleFactor ?? 1
      },
      onCapture
    );
    driver.screencast = handle;
    return handle;
  }

  artifactsDir(resourceId: string): string {
    return join(this.options.launch.rootDir, 'artifacts', resourceId);
  }

  /** Trusted desktop composition only. Never exposed as a browser tool or CDP endpoint. */
  async borrowApplicationPage<T>(
    binding: ResourceBinding,
    assertCurrent: () => Promise<void>,
    consume: (page: unknown) => Promise<T>
  ): Promise<T> {
    const driver = this.requireSession(binding);
    const check = async () => {
      await assertCurrent();
      if (
        this.sessions.get(binding.resourceId) !== driver ||
        driver.session.page.isClosed() ||
        driver.binding?.activationId !== binding.activationId ||
        driver.binding?.generation !== binding.generation
      )
        throw new Error('target_changed: application browser binding expired');
    };
    await check();
    const result = await consume(driver.session.page);
    await check();
    return result;
  }

  private requireSession(binding: ResourceBinding): DriverSession {
    const driver = this.sessions.get(binding.resourceId);
    if (!driver)
      throw new Error(`target_changed: no live browser session for resource ${binding.resourceId}`);
    return driver;
  }

  private checkBinding(driver: DriverSession, envelope: TrustedExecutionEnvelope): void {
    if (
      driver.binding &&
      (driver.binding.activationId !== envelope.binding.activationId ||
        driver.binding.generation !== envelope.binding.generation)
    ) {
      throw new Error(
        'target_changed: binding belongs to a replaced activation; reobserve on the new one'
      );
    }
  }
}

function refusedReceipt(
  operationId: string,
  code: 'observation_stale' | 'target_changed',
  message: string
): ActionReceipt {
  return {
    operationId,
    execution: 'rejected',
    effect: 'none',
    verification: 'not_checked',
    attachmentIds: [],
    errorCode: code,
    errorDetail: message
  };
}

/** One-shot bounded wait for a download event still in flight (ms). */
function graceForFirstDownload(driver: DriverSession, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, timeoutMs);
    const onDownload = () => done();
    function done(): void {
      clearTimeout(timer);
      driver.session.context.off('download', onDownload);
      resolve();
    }
    driver.session.context.on('download', onDownload);
  });
}

function mapCloseReason(reason: string): CloseReceipt['reason'] {
  if (reason.startsWith('user_stop')) return 'user_stop';
  if (reason.startsWith('idle')) return 'idle_timeout';
  if (reason.startsWith('drain')) return 'drain';
  if (reason.startsWith('revoke')) return 'revoked';
  if (reason.startsWith('host')) return 'host_shutdown';
  return 'error';
}
