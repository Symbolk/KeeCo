/**
 * Cua Driver provider — WP08 minimal vertical (2026-10-16).
 *
 * Maps the KeeCo interaction contracts (Provider port, semantic actions,
 * observations) onto the pinned cua-driver binary through the CLI transport.
 * Mapping table (driver 0.34.1 schemas, .local/spikes/wp08-cua evidence):
 *
 *   KeeCo                      cua-driver
 *   -------------------------  -------------------------------------------
 *   activate(target)           click {pid, element_token}            (AX press)
 *   set_text replace           set_value {pid, element_token, value} (AXValue write)
 *   set_text append            type_text {pid, element_token, text}  (kAXSelectedText insert)
 *   select(values[0])          set_value {pid, element_token, value} (AXPopUpButton pick)
 *   scroll(axis, delta)        scroll {pid, element_token, direction, amount}
 *   key(chord tokens)          press_key {key} / hotkey {keys:[mods..., key]} (per token)
 *   pointer(x, y, frame)       click {pid, window_id, x, y, count, capture_id?}
 *   drag(from, to, frame)      drag {pid, window_id, delivery_mode:'foreground', …}
 *
 * Coordinate spaces (the subtle part):
 * - Contract pointer/drag coordinates are LOGICAL pixels of the frame's
 *   logical space; the driver takes window-local SCREENSHOT pixels of the PNG
 *   it returned. The transform's scale is computed as capturedWidth/logicalWidth
 *   from the same snapshot — self-consistent whether or not the driver capped
 *   the PNG long edge — and `capture_id` rides along so the driver admits the
 *   action against that exact capture atomically.
 * - Driver element frames are global screen points; the contract box is in the
 *   observation's logical space, so window-scoped parts rebase by window_bounds.
 *
 * Honesty rules encoded here:
 * - Multi-value select is refused `capability_unavailable` (native macOS
 *   popups are single-select; a silent first-value pick would lie).
 * - Desktop-scope pixel actions are refused `capability_unavailable` in this
 *   slice (window-scoped captures only) rather than guessed.
 * - `dom` observation mode is refused on native surfaces.
 * - After every executed action the surface revision bumps, every element
 *   token dies, and a consumed pixel capture is dropped — the driver's own
 *   per-turn invariant, so the model must re-observe between actions.
 * - The TCC gate (`permissions_pending`, exit 75) maps to
 *   `permission_required`/takeover — granting is user action, never retried
 *   in a loop by this code.
 */

import { newEntityId } from '@keeco/ids';
import {
  interactionError,
  OBSERVATION_IMAGE_MAX_BYTES,
  OBSERVATION_IMAGE_MAX_EDGE_PX,
  OBSERVATION_NODES_MAX,
  type ActionReceipt,
  type CloseReceipt,
  type InteractionError,
  type Observation,
  type ObservationPart,
  type ProviderCapabilities,
  type ResourceBinding,
  type SemanticAction
} from '@keeco/interaction-contracts';
import {
  admitMedia,
  DEFAULT_MEDIA_MAX_DECODED_BYTES,
  DEFAULT_MEDIA_MAX_PIXELS,
  type ObserveRequest,
  type OwnedAttachmentPort,
  type Provider,
  type ResourceBindingOpen,
  type TrustedExecutionEnvelope,
  type TrustedResourceSpec,
  type ValidatedAction
} from '@keeco/interaction-runtime';
import { CuaDriverCliClient } from './cli-client.js';

/** Bounded per-resource registries (same discipline as browser targets). */
const ELEMENT_REGISTRY_MAX = 512;
const OBSERVATION_REGISTRY_MAX = 256;
const CAPTURE_REGISTRY_MAX = 32;
/** Scroll conversion: logical pixels per wheel notch (documented heuristic;
 *  the driver takes notches 1..50, the contract takes pixel deltas). */
const PIXELS_PER_NOTCH = 40;
/** Close-reason vocabulary accepted from the runtime (CloseReceipt enum). */
const CLOSE_REASONS = [
  'user_stop',
  'idle_timeout',
  'error',
  'drain',
  'revoked',
  'host_shutdown'
] as const;

interface ElementDescriptor {
  readonly token: string;
  readonly role: string;
  readonly label: string | undefined;
  readonly valuePreview: string | undefined;
  readonly box: { x: number; y: number; width: number; height: number } | undefined;
}

interface FrameCapture {
  readonly displayOnly: boolean;
  readonly transformRevision: number;
  readonly scale: number;
  readonly pid: number | null;
  readonly windowId: number | null;
  readonly captureId?: string;
}

interface ResourceSession {
  readonly closeOwnedApplication?: () => Promise<void>;
  readonly resourceId: string;
  pid: number | null;
  windowId: number | null;
  readonly appRef: string | null;
  /** True when WE launched the app (isolated) — only then may close kill it. */
  readonly launched: boolean;
  surfaceRevision: number;
  transformRevision: number;
  frameSequence: number;
  transformKey: string | null;
  /** observationId → surface revision it was captured at. */
  readonly observations: Map<string, number>;
  readonly elements: Map<string, { revision: number; descriptor: ElementDescriptor }>;
  readonly byDescriptor: Map<string, string>;
  readonly captures: Map<string, FrameCapture>;
}

export interface CuaProviderDeps {
  /** Trusted host-only launcher for an owned app (for example a disposable
   * test fixture). Must resolve an exact allowlisted appRef, return a fresh
   * process and clean up if launch fails. Never supplied by model arguments. */
  readonly launchOwnedApplication?: (
    appRef: string,
    signal: AbortSignal
  ) => Promise<{ pid: number; close(): Promise<void> }>;
  /** Client over the pinned binary (transport seams stay testable). */
  readonly client: CuaDriverCliClient;
  /** Resolved provider version — the manifest pin (0.34.1 today). */
  readonly version: string;
  /** Owner-scoped attachment store for image observations. */
  readonly attachments: OwnedAttachmentPort;
}

/** Driver tool result after unwrap: {structuredContent} or the raw body. */
function unwrap(result: unknown): Record<string, unknown> {
  if (result !== null && typeof result === 'object' && !Array.isArray(result)) {
    const record = result as Record<string, unknown>;
    const nested = record['structuredContent'];
    if (nested !== null && typeof nested === 'object' && !Array.isArray(nested)) {
      return nested as Record<string, unknown>;
    }
    return record;
  }
  return {};
}

function text(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value.slice(0, max) : undefined;
}

function numberOr(value: unknown, fallback: number | null): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Driver effect field → receipt effect vocabulary ('none' stays 'possible'). */
function effectOf(body: Record<string, unknown>): 'confirmed' | 'possible' {
  const effect = body['effect'];
  return effect === 'confirmed' ? 'confirmed' : 'possible';
}

export class CuaProvider implements Provider {
  private readonly sessions = new Map<string, ResourceSession>();
  private capabilitiesCache: { at: number; value: ProviderCapabilities } | null = null;

  constructor(private readonly deps: CuaProviderDeps) {}

  /** Probe TCC through the driver itself (check_permissions is read-only). */
  private async probePermissions(): Promise<{
    accessibility: 'granted' | 'denied' | 'prompt' | 'unknown';
    screenCapture: 'granted' | 'denied' | 'prompt' | 'unknown';
    message: string;
  }> {
    const result = await this.deps.client.call('check_permissions', { prompt: false });
    if (result.ok) {
      const body = unwrap(result.json);
      const state = (value: unknown): 'granted' | 'denied' | 'prompt' | 'unknown' =>
        value === true
          ? 'granted'
          : value === false
            ? 'denied'
            : value === 'granted' || value === 'denied' || value === 'prompt'
              ? value
              : 'unknown';
      return {
        accessibility: state(body['accessibility']),
        screenCapture: state(body['screen_recording'] ?? body['screen_capture']),
        message: text(body['reason'], 400) ?? ''
      };
    }
    if (result.kind === 'permission_pending') {
      return { accessibility: 'unknown', screenCapture: 'unknown', message: result.message };
    }
    return {
      accessibility: 'unknown',
      screenCapture: 'unknown',
      message: result.kind === 'tool_error' ? result.message : 'driver transport failure'
    };
  }

  async describe(): Promise<ProviderCapabilities> {
    return (await this.describeSnapshot()).value;
  }

  /** Capture the time of the permissions check together with its result, including cache hits. */
  async describeSnapshot(): Promise<{ at: number; value: ProviderCapabilities }> {
    const cached = this.capabilitiesCache;
    if (cached && Date.now() - cached.at < 5_000) return cached;
    const probe = await this.probePermissions();
    const available = probe.accessibility === 'granted' && probe.screenCapture === 'granted';
    const reason =
      `cua-driver TCC gate: Accessibility=${probe.accessibility}, Screen Recording=${probe.screenCapture}` +
      (probe.message === '' ? '' : ` (${probe.message})`) +
      ' — grant both to KeeComputerUse.app in System Settings > Privacy & Security (user action)';
    const capabilities: ProviderCapabilities = {
      protocolVersion: { major: 1, minor: 0 },
      providerId: 'cua',
      providerVersion: this.deps.version,
      surfaceKinds: ['native-window'],
      observationModes: ['ax', 'image'],
      actions: ['activate', 'set_text', 'select', 'scroll', 'key', 'pointer', 'drag'],
      executionModes: ['foreground'],
      backgroundActions: [],
      // Frame streaming (native-frame) lands with the view-lane slice; the
      // honest empty list is why computer resources expose no view tickets yet.
      viewTransports: ['native-frame'],
      fileTransfer: { download: false, upload: false },
      inputModalities: ['mouse', 'keyboard'],
      platform: {
        os: 'macos',
        arch: process.arch === 'x64' ? 'x64' : process.arch === 'arm64' ? 'arm64' : 'other'
      },
      permissionStates: [
        { permission: 'accessibility', state: probe.accessibility },
        { permission: 'screen_capture', state: probe.screenCapture }
      ],
      available,
      ...(available ? {} : { availabilityReason: reason.slice(0, 500) })
    };
    this.capabilitiesCache = { at: Date.now(), value: capabilities };
    return this.capabilitiesCache;
  }

  async open(spec: TrustedResourceSpec, _signal: AbortSignal): Promise<ResourceBindingOpen> {
    if (spec.kind !== 'computer')
      throw interactionError(
        'capability_unavailable',
        'the cua provider serves computer resources only',
        false
      );
    if (spec.launchMode === 'attach')
      throw interactionError(
        'capability_unavailable',
        'attach launch mode is not implemented for the cua provider in this slice — use isolated',
        false
      );
    // Desktop scope (no appRef): no launch, the resource observes the whole
    // display. App scope: launch an isolated instance so concurrent resources
    // never clobber one shared window (driver guidance for single-instance apps).
    let pid: number | null = null;
    let windowId: number | null = null;
    let launched = false;
    let closeOwnedApplication: (() => Promise<void>) | undefined;
    const appRef = spec.appRef ?? null;
    if (appRef !== null) {
      const owned = await this.deps.launchOwnedApplication?.(appRef, _signal);
      closeOwnedApplication = owned?.close;
      const body: Record<string, unknown> =
        owned ??
        unwrap(
          await this.expect(
            'launch_app',
            {
              ...(/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/.test(appRef)
                ? { bundle_id: appRef }
                : { name: appRef }),
              creates_new_application_instance: true
            },
            'app launch refused'
          )
        );
      pid = numberOr(body['pid'], null);
      if (pid === null) throw new Error('launch_app returned no pid');
      launched = true;
      const windows = Array.isArray(body['windows']) ? (body['windows'] as unknown[]) : [];
      for (const entry of windows) {
        const id = numberOr(
          entry !== null && typeof entry === 'object'
            ? (entry as Record<string, unknown>)['window_id']
            : null,
          null
        );
        if (id !== null) {
          windowId = id;
          break;
        }
      }
      // The window may not exist the instant the process does (launch_state);
      // observe() resolves it lazily via list_windows before first use.
    } else {
      const size = await this.expect('get_screen_size', {}, 'desktop probe refused');
      if (numberOr(unwrap(size)['width'], null) === null)
        throw new Error('get_screen_size returned no width');
    }
    const session: ResourceSession = {
      resourceId: spec.resourceId,
      pid,
      windowId,
      appRef,
      launched,
      ...(closeOwnedApplication ? { closeOwnedApplication } : {}),
      // Both counters start at 0 so the first observation is revision 1 and
      // the first image frame is f1 (monotonic from the resource's birth).
      surfaceRevision: 0,
      transformRevision: 0,
      frameSequence: 0,
      transformKey: null,
      observations: new Map(),
      elements: new Map(),
      byDescriptor: new Map(),
      captures: new Map()
    };
    // Finish the foreground launch before publishing the first frame. macOS
    // may otherwise return a pre-activation frame that changes on first input.
    if (session.launched) {
      try {
        await this.resolveWindow(session);
        await this.focusWindow(session);
      } catch (error) {
        if (session.closeOwnedApplication) await session.closeOwnedApplication();
        else await this.deps.client.call('kill_app', { pid: session.pid });
        throw error;
      }
    }
    this.sessions.set(spec.resourceId, session);
    return {
      binding: {
        resourceId: spec.resourceId,
        activationId: spec.resourceId,
        generation: 1,
        nodeId: spec.nodeId,
        providerId: spec.providerId,
        providerVersion: spec.providerVersion
      },
      handleRef: `cua:${spec.resourceId}`
    };
  }

  activeResourceIds(): string[] {
    return [...this.sessions.keys()];
  }
  surfaceRevision(resourceId: string): number | null {
    return this.sessions.get(resourceId)?.transformRevision ?? null;
  }
  observationRevision(resourceId: string): number | null {
    return this.sessions.get(resourceId)?.surfaceRevision ?? null;
  }

  /** Capture-only preview never replaces the agent's AX snapshot/element tokens. */
  async captureLive(binding: ResourceBinding, envelope: TrustedExecutionEnvelope) {
    const session = this.requireSession(binding.resourceId);
    await this.resolveWindow(session);
    const staged = await this.deps.client.stageDir();
    try {
      const window = session.pid !== null && session.windowId !== null;
      const result = await this.expect(
        window ? 'get_window_state' : 'get_desktop_state',
        {
          ...(window
            ? {
                pid: session.pid,
                window_id: session.windowId,
                include_accessibility_tree: false,
                display_only: true
              }
            : {}),
          max_image_dimension: OBSERVATION_IMAGE_MAX_EDGE_PX,
          screenshot_out_file: `${staged}/shot.png`
        },
        'live capture refused'
      );
      return await this.imagePart(staged, unwrap(result), session, envelope, true);
    } finally {
      await this.deps.client.dropStaged(staged);
    }
  }

  /** A human click on a preview gets a fresh actionable capture at the same
   * geometry. Watching itself never replaces the agent's target snapshot. */
  async prepareHumanAction(
    action: SemanticAction,
    envelope: TrustedExecutionEnvelope
  ): Promise<SemanticAction> {
    if (action.kind === 'scroll' && action.at) {
      const grounded = await this.prepareHumanAction(
        { kind: 'pointer', target: action.target, ...action.at, action: 'click' },
        envelope
      );
      if (grounded.kind !== 'pointer') throw new Error('coordinate grounding failed');
      return {
        ...action,
        target: grounded.target,
        at: { ...action.at, frameRef: grounded.frameRef }
      };
    }
    if (action.kind !== 'pointer' && action.kind !== 'drag') return action;
    const session = this.requireSession(envelope.binding.resourceId);
    const frame = session.captures.get(action.frameRef);
    if (
      !frame ||
      frame.transformRevision !== action.transformRevision ||
      session.transformRevision !== action.transformRevision
    )
      throw interactionError('observation_stale', 'display frame is no longer current', false);
    await this.focusWindow(session);
    const fresh = await this.observe(
      envelope.binding,
      { modes: ['image'] },
      envelope,
      AbortSignal.timeout(60_000)
    );
    const image = fresh.parts.find((part) => part.mode === 'image');
    if (!image || image.transform.transformRevision !== action.transformRevision)
      throw interactionError(
        'observation_stale',
        'window geometry changed before human input',
        false
      );
    return {
      ...action,
      frameRef: image.frameRef,
      target: {
        observationId: fresh.observationId,
        targetRef: fresh.targetRef,
        revision: fresh.revision
      }
    };
  }

  async observe(
    binding: ResourceBinding,
    request: ObserveRequest,
    envelope: TrustedExecutionEnvelope,
    _signal: AbortSignal
  ): Promise<Observation> {
    const session = this.requireSession(binding.resourceId);
    await this.resolveWindow(session);
    const wantsImage = request.modes.includes('image');
    const wantsAx = request.modes.includes('ax');
    if (!wantsAx && !wantsImage)
      throw interactionError(
        'capability_unavailable',
        'dom observation mode is not available on native surfaces — use ax or image',
        false
      );
    const parts: ObservationPart[] = [];

    if (session.pid !== null && session.windowId !== null) {
      const staged = wantsImage ? await this.deps.client.stageDir() : null;
      try {
        const snapshotArgs = {
          pid: session.pid,
          window_id: session.windowId,
          ...(wantsAx ? { max_elements: OBSERVATION_NODES_MAX, timeout_ms: 5000 } : {}),
          ...(!wantsAx ? { include_accessibility_tree: false } : {}),
          ...(!wantsImage ? { include_screenshot: false } : {}),
          ...(wantsImage
            ? { max_image_dimension: request.imageLongEdgePx ?? OBSERVATION_IMAGE_MAX_EDGE_PX }
            : {}),
          ...(wantsImage && staged !== null ? { screenshot_out_file: `${staged}/shot.png` } : {})
        };
        let snapshot: unknown;
        for (let attempt = 0; ; attempt++) {
          try {
            snapshot = await this.expect(
              'get_window_state',
              snapshotArgs,
              'window snapshot refused'
            );
            break;
          } catch (error) {
            // ScreenCaptureKit can temporarily return no frame during a
            // window transition. Retry only this read of the exact window;
            // no input has been dispatched and no action is replayed.
            if (
              attempt >= 2 ||
              _signal.aborted ||
              !String((error as { message?: string })?.message).includes('No content produced')
            )
              throw error;
            await new Promise((resolve) => setTimeout(resolve, 200));
          }
        }
        // This provider explicitly advertises foreground execution. Some
        // native apps do not materialize their AX window until first focus.
        // Activate only our isolated launch, verify the exact window, then
        // retry once; never substitute a sibling window's elements.
        if (
          wantsAx &&
          session.launched &&
          unwrap(snapshot)['degraded'] === true &&
          String(unwrap(snapshot)['degraded_reason']).startsWith('ax_window_unresolved')
        ) {
          await this.deps.client.call('bring_to_front', {
            pid: session.pid,
            window_id: session.windowId
          });
          // An OS activation request may be only partially fulfilled (for
          // example across Spaces). It is not evidence of a usable window:
          // re-read the exact window and require its own AX resolution.
          snapshot = await this.expect(
            'get_window_state',
            { ...snapshotArgs, timeout_ms: 5000 },
            'window snapshot refused'
          );
          if (unwrap(snapshot)['degraded'] === true)
            throw interactionError(
              'target_changed',
              'native window accessibility is not ready',
              true
            );
        }
        const body = unwrap(snapshot);
        session.surfaceRevision += 1;
        if (wantsAx) parts.push(this.axPart(body, session));
        if (wantsImage && staged !== null) {
          const imagePart = await this.imagePart(staged, body, session, envelope);
          if (imagePart !== null) parts.push(imagePart);
        }
      } finally {
        if (staged !== null) await this.deps.client.dropStaged(staged);
      }
    } else if (wantsImage) {
      // Desktop-scoped image: full display capture, vision-only.
      const staged = await this.deps.client.stageDir();
      try {
        const shot = await this.expect(
          'get_desktop_state',
          {
            max_image_dimension: request.imageLongEdgePx ?? OBSERVATION_IMAGE_MAX_EDGE_PX,
            screenshot_out_file: `${staged}/shot.png`
          },
          'desktop capture refused'
        );
        const body = unwrap(shot);
        session.surfaceRevision += 1;
        const imagePart = await this.imagePart(staged, body, session, envelope);
        if (imagePart !== null) parts.push(imagePart);
      } finally {
        await this.deps.client.dropStaged(staged);
      }
    } else {
      // Desktop-scope ax: light no-TCC discovery read (apps + windows).
      const tree = await this.expect('get_accessibility_tree', {}, 'desktop tree refused');
      const body = unwrap(tree);
      session.surfaceRevision += 1;
      parts.push(this.desktopAxPart(body));
    }

    if (parts.length === 0)
      throw interactionError(
        'capability_unavailable',
        'no observation mode applied to this resource scope',
        false
      );
    const observationId = newEntityId();
    this.rememberObservation(session, observationId);
    return {
      observationId,
      resourceId: binding.resourceId,
      activationId: binding.activationId,
      generation: binding.generation,
      capturedAt: new Date().toISOString(),
      revision: session.surfaceRevision,
      targetRef: session.windowId !== null ? `win:${session.pid}:${session.windowId}` : 'desktop',
      parts,
      truncated: parts.some((part) => part.mode !== 'image' && part.truncated)
    };
  }

  async act(
    validated: ValidatedAction,
    envelope: TrustedExecutionEnvelope,
    _signal: AbortSignal
  ): Promise<ActionReceipt> {
    const session = this.requireSession(envelope.binding.resourceId);
    const action = validated.action;
    const failure = this.checkTarget(session, action);
    if (failure) throw failure;

    const dispatch = await this.dispatchAction(session, action);
    // Driver invariant: the next snapshot replaces element tokens, and the
    // world changed — the surface revision bumps so any action quoting an
    // older observation is honestly stale until a fresh observe. A consumed
    // pixel capture (pointer path) is dropped: the driver admitted that exact
    // capture atomically and will not admit it twice.
    session.surfaceRevision += 1;
    session.elements.clear();
    session.byDescriptor.clear();
    if (action.kind === 'pointer') session.captures.delete(action.frameRef);
    return {
      operationId: envelope.operationId,
      execution: 'completed',
      effect: dispatch.effect,
      verification: 'not_checked',
      attachmentIds: []
    };
  }

  async close(binding: ResourceBinding, reason: string): Promise<CloseReceipt> {
    const session = this.sessions.get(binding.resourceId);
    if (!session)
      return {
        resourceId: binding.resourceId,
        activationId: binding.activationId,
        reason: 'user_stop',
        cleanedUp: true,
        leftovers: []
      };
    this.sessions.delete(binding.resourceId);
    const closeReason = (CLOSE_REASONS as readonly string[]).includes(reason)
      ? (reason as CloseReceipt['reason'])
      : 'user_stop';
    const leftovers: CloseReceipt['leftovers'] = [];
    if (session.launched && session.pid !== null) {
      const kill = session.closeOwnedApplication
        ? await session
            .closeOwnedApplication()
            .then(() => ({ ok: true as const }))
            .catch(() => ({ ok: false as const, message: 'owned application cleanup failed' }))
        : await this.deps.client.call('kill_app', { pid: session.pid });
      if (!kill.ok)
        leftovers.push({
          kind: 'process',
          ref: `pid:${String(session.pid)}`,
          note: `kill_app refused (${kill.message}) — reason ${reason}`
        });
    }
    // The CLI lifecycle belongs to this provider, not one resource. Ending
    // it here would invalidate every other live app's snapshots and input.
    // dispose() ends it after all owned resources have closed.
    return {
      resourceId: binding.resourceId,
      activationId: binding.activationId,
      reason: closeReason,
      cleanedUp: leftovers.length === 0,
      leftovers
    };
  }

  async applications(): Promise<Array<{ appRef: string; name: string }>> {
    const body = unwrap(await this.expect('list_apps', {}, 'application list refused'));
    const apps = Array.isArray(body['apps']) ? body['apps'] : [];
    const seen = new Set<string>();
    return apps
      .flatMap((app: unknown) => {
        if (!app || typeof app !== 'object') return [];
        const record = app as Record<string, unknown>;
        const appRef = text(record['bundle_id'], 256),
          name = text(record['name'], 200);
        if (!appRef || !name || seen.has(appRef)) return [];
        seen.add(appRef);
        return [{ appRef, name }];
      })
      .slice(0, 512);
  }

  /** Live sessions (composition diagnostics / tests). */
  sessionCount(): number {
    return this.sessions.size;
  }

  /**
   * Host-shutdown disposal (§21 orphan discipline): kill every launched app
   * and end every lifecycle session now. Resource rows are NOT touched —
   * lease TTL / recovery owns their expiry, same as a crash. Composition
   * roots MUST call this on process close.
   */
  async dispose(): Promise<{ disposed: number; leftovers: number }> {
    const sessions = [...this.sessions.values()];
    this.sessions.clear();
    let leftovers = 0;
    for (const session of sessions) {
      if (session.launched && session.pid !== null) {
        const kill = session.closeOwnedApplication
          ? await session
              .closeOwnedApplication()
              .then(() => ({ ok: true }))
              .catch(() => ({ ok: false }))
          : await this.deps.client.call('kill_app', { pid: session.pid });
        if (!kill.ok) leftovers += 1;
      }
    }
    await this.deps.client.call('end_session', {});
    return { disposed: sessions.length, leftovers };
  }

  /** Resolve a launched app's first window lazily (window may lag the pid). */
  private async resolveWindow(session: ResourceSession): Promise<void> {
    if (session.windowId !== null || session.pid === null) return;
    for (let attempt = 0; attempt < 10; attempt++) {
      const listed = await this.deps.client.call('list_windows', { pid: session.pid });
      const windows = listed.ok ? unwrap(listed.json)['windows'] : undefined;
      if (Array.isArray(windows)) {
        for (const entry of windows) {
          const id = numberOr(
            entry !== null && typeof entry === 'object'
              ? (entry as Record<string, unknown>)['window_id']
              : null,
            null
          );
          if (id !== null) {
            session.windowId = id;
            return;
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    // An app-scoped resource never falls back to capturing the whole desktop.
    throw interactionError('target_changed', 'application window is not ready', true);
  }

  private async focusWindow(session: ResourceSession): Promise<void> {
    if (session.pid === null || session.windowId === null) return;
    try {
      await this.expect(
        'bring_to_front',
        { pid: session.pid, window_id: session.windowId },
        'window activation refused'
      );
    } catch (error) {
      // Across macOS Spaces the exact window can be AX-focused without being
      // globally frontmost. Background input does not require foregroundness;
      // the subsequent exact-window snapshot and driver's capture fence still
      // must succeed. Never swallow permission, transport or other failures.
      if (
        !String((error as { message?: string })?.message).includes(
          'bring_to_front_exact_window_unverified'
        )
      )
        throw error;
    }
  }

  private requireSession(resourceId: string): ResourceSession {
    const session = this.sessions.get(resourceId);
    if (!session) throw interactionError('target_changed', 'no live cua session', false);
    return session;
  }

  private async expect(
    tool: string,
    args: Record<string, unknown>,
    what: string
  ): Promise<unknown> {
    const result = await this.deps.client.call(tool, args);
    if (result.ok) return result.json;
    if (result.kind === 'permission_pending')
      throw interactionError('permission_required', `${what}: ${result.message}`, false);
    if (result.kind === 'tool_error') {
      // These driver refusals happen before posting any pixel input. Require
      // a fresh frame; never treat them as a delivered or replayable effect.
      if (/"code"\s*:\s*"(?:px_capture_unavailable|px_frame_mismatch)"/.test(result.message))
        throw interactionError(
          'observation_stale',
          'native input requires a fresh window capture',
          false
        );
      throw interactionError('target_changed', `${what}: ${result.message}`, false);
    }
    throw interactionError('node_offline', `${what}: ${result.message}`, true);
  }

  private rememberObservation(session: ResourceSession, observationId: string): void {
    if (session.observations.size >= OBSERVATION_REGISTRY_MAX) {
      const oldest = session.observations.keys().next().value;
      if (oldest !== undefined) session.observations.delete(oldest);
    }
    session.observations.set(observationId, session.surfaceRevision);
  }

  /** Register driver elements → bounded ref registry with descriptor reuse. */
  private axPart(
    body: Record<string, unknown>,
    session: ResourceSession
  ): Extract<ObservationPart, { mode: 'ax' }> {
    const raw = Array.isArray(body['elements']) ? (body['elements'] as unknown[]) : [];
    const reported = numberOr(body['element_count'], raw.length) ?? raw.length;
    const truncated = body['truncated'] === true || raw.length < reported;
    // Driver AX frames are global screen points; rebase to window-local
    // logical coordinates — the space this observation's transform defines.
    const windowBounds = frameOf(body['window_bounds']);
    const nodes: Array<Record<string, unknown>> = [];
    const refByIndex = new Map<number, string>();
    const parentLinks: Array<{ node: Record<string, unknown>; parentIndex: number }> = [];
    for (const entry of raw) {
      if (nodes.length >= OBSERVATION_NODES_MAX) break;
      if (entry === null || typeof entry !== 'object') continue;
      const element = entry as Record<string, unknown>;
      const token = text(element['element_token'], 256);
      const role = text(element['role'], 64);
      if (token === undefined || role === undefined) continue;
      const box = rebase(frameOf(element['frame']), windowBounds);
      const descriptor: ElementDescriptor = {
        token,
        role,
        label: text(element['label'], 1_000),
        valuePreview: text(element['value'], 200),
        box
      };
      // Descriptor reuse (WP13 step-4 idiom): an unchanged element hands back
      // the ref a prior observation already minted — no registry churn.
      const key = JSON.stringify(descriptor);
      const existing = session.byDescriptor.get(key);
      const ref = existing ?? token;
      if (existing === undefined) {
        if (session.elements.size >= ELEMENT_REGISTRY_MAX) {
          const oldest = session.elements.keys().next().value;
          if (oldest !== undefined) {
            const dropped = session.elements.get(oldest);
            session.elements.delete(oldest);
            if (dropped) session.byDescriptor.delete(JSON.stringify(dropped.descriptor));
          }
        }
        session.elements.set(ref, { revision: session.surfaceRevision, descriptor });
        session.byDescriptor.set(key, ref);
      }
      const index = numberOr(element['element_index'], null);
      if (index !== null) refByIndex.set(index, ref);
      const node: Record<string, unknown> = {
        ref,
        axRole: role,
        ...(descriptor.label !== undefined ? { label: descriptor.label } : {}),
        ...(descriptor.valuePreview !== undefined ? { valuePreview: descriptor.valuePreview } : {}),
        ...(Array.isArray(element['actions'])
          ? {
              supportedActions: (element['actions'] as unknown[])
                .filter(
                  (name): name is string =>
                    typeof name === 'string' && name.length > 0 && name.length <= 64
                )
                .slice(0, 32)
            }
          : {}),
        ...(box !== undefined ? { box } : {})
      };
      nodes.push(node);
      const parentIndex = numberOr(element['parent_index'], null);
      if (parentIndex !== null) parentLinks.push({ node, parentIndex });
    }
    // Second pass: parent links resolved via the driver's parent_index.
    for (const { node, parentIndex } of parentLinks) {
      const parentRef = refByIndex.get(parentIndex);
      if (parentRef !== undefined && parentRef !== node['ref']) node['parentRef'] = parentRef;
    }
    // 0.34.1 indexes actionable rows only. Static display values (including
    // Calculator's result) exist solely in tree_markdown. Preserve them as
    // read-only evidence, never register them as actionable element tokens.
    const markdown = text(body['tree_markdown'], 64_000) ?? '';
    for (const line of markdown.split('\n')) {
      if (nodes.length >= OBSERVATION_NODES_MAX) break;
      const match = /^\s*- AXStaticText(?: =)? "(.*)"$/.exec(line);
      if (!match?.[1]) continue;
      nodes.push({
        ref: `static:${session.surfaceRevision}:${nodes.length}`,
        axRole: 'AXStaticText',
        valuePreview: match[1].slice(0, 200),
        supportedActions: []
      });
    }
    return {
      mode: 'ax',
      ...(session.windowId !== null ? { windowRef: `win:${session.pid}:${session.windowId}` } : {}),
      ...(session.appRef !== null ? { appRef: session.appRef } : {}),
      nodes: nodes as Extract<ObservationPart, { mode: 'ax' }>['nodes'],
      truncated
    };
  }

  private desktopAxPart(body: Record<string, unknown>): Extract<ObservationPart, { mode: 'ax' }> {
    const raw = Array.isArray(body['windows']) ? (body['windows'] as unknown[]) : [];
    const apps = Array.isArray(body['apps']) ? (body['apps'] as unknown[]) : [];
    const nodes: Array<Record<string, unknown>> = [];
    for (const app of apps.slice(0, 200)) {
      if (app === null || typeof app !== 'object') continue;
      const record = app as Record<string, unknown>;
      const name = text(record['name'] ?? record['app_name'], 64);
      if (name === undefined) continue;
      nodes.push({ ref: `app:${name}`, axRole: 'application', label: name });
    }
    for (const win of raw.slice(0, 500)) {
      if (win === null || typeof win !== 'object') continue;
      const record = win as Record<string, unknown>;
      const windowId = numberOr(record['window_id'], null);
      if (windowId === null) continue;
      const box = frameOf(record['bounds']);
      nodes.push({
        ref: `win:${numberOr(record['pid'], 0)}:${windowId}`,
        axRole: 'window',
        ...(text(record['title'], 1_000) !== undefined
          ? { label: text(record['title'], 1_000) as string }
          : {}),
        ...(box !== undefined ? { box } : {})
      });
    }
    return {
      mode: 'ax',
      nodes: nodes as Extract<ObservationPart, { mode: 'ax' }>['nodes'],
      truncated: raw.length + apps.length > 700
    };
  }

  private async imagePart(
    staged: string,
    body: Record<string, unknown>,
    session: ResourceSession,
    envelope: TrustedExecutionEnvelope,
    displayOnly = false
  ): Promise<Extract<ObservationPart, { mode: 'image' }> | null> {
    const bytes = await this.deps.client.readStaged(`${staged}/shot.png`);
    // The image-part contract ceiling (768 KiB) is enforced at admission so
    // an oversized capture is a precise result_too_large refusal, never a
    // silently dropped part.
    const admitted = await admitMedia({
      ownerSubjectId: envelope.subjectId,
      runId: envelope.runId,
      mimeType: 'image/png',
      base64: Buffer.from(bytes).toString('base64'),
      attachments: this.deps.attachments,
      limits: {
        maxBytes: OBSERVATION_IMAGE_MAX_BYTES,
        maxPixels: DEFAULT_MEDIA_MAX_PIXELS,
        maxDecodedBytes: DEFAULT_MEDIA_MAX_DECODED_BYTES,
        allowedMimeTypes: ['image/png']
      }
    });
    if (admitted.outcome === 'refused') throw admitted.error;
    const windowBounds = session.windowId !== null ? frameOf(body['window_bounds']) : undefined;
    // Self-consistent scale: captured PNG px per logical px, correct whether
    // or not the driver capped the long edge (native backing vs downscaled).
    const scale =
      windowBounds !== undefined && windowBounds.width > 0
        ? admitted.width / windowBounds.width
        : ((numberOr(body['screenshot_scale'], null) ?? 1) as number);
    const logicalWidth = windowBounds?.width ?? admitted.width / scale;
    const logicalHeight = windowBounds?.height ?? admitted.height / scale;
    const transformKey = JSON.stringify([
      session.pid,
      session.windowId,
      // Inputs are window-local: moving the window changes neither their
      // origin nor their scale. Resizes and capture scale changes still fence.
      // Display-only driver captures may omit window_bounds. Their pixel
      // dimensions and screenshot_scale describe the same local transform.
      { width: logicalWidth, height: logicalHeight },
      scale,
      admitted.width,
      admitted.height
    ]);
    if (session.transformKey !== transformKey) {
      session.transformRevision += 1;
      session.transformKey = transformKey;
    }
    const frameRef = `f${String(++session.frameSequence)}`;
    if (session.captures.size >= CAPTURE_REGISTRY_MAX) {
      const oldest = session.captures.keys().next().value;
      if (oldest !== undefined) session.captures.delete(oldest);
    }
    const captureId = text(body['capture_id'], 256);
    session.captures.set(frameRef, {
      displayOnly,
      transformRevision: session.transformRevision,
      scale,
      pid: session.pid,
      windowId: session.windowId,
      ...(captureId !== undefined ? { captureId } : {})
    });
    return {
      mode: 'image',
      attachmentRef: admitted.attachmentId,
      frameRef,
      mimeType: 'image/png',
      byteSize: admitted.byteSize,
      widthPx: admitted.width,
      heightPx: admitted.height,
      transform: {
        transformRevision: session.transformRevision,
        origin: { x: 0, y: 0 },
        scale,
        rotation: '0',
        capturedWidthPx: admitted.width,
        capturedHeightPx: admitted.height,
        logicalWidth,
        logicalHeight
      }
    };
  }

  /**
   * Target discipline: the quoted observation must be live, and element
   * actions must quote the current registry revision. Pixel actions
   * (pointer/drag) must quote the CURRENT surface revision — one pixel action
   * per observation, mirroring the driver's atomic capture admission.
   */
  private checkTarget(session: ResourceSession, action: SemanticAction): InteractionError | null {
    if (action.kind === 'scroll' && action.at)
      return this.checkTarget(session, {
        kind: 'pointer',
        target: action.target,
        ...action.at,
        action: 'click'
      });
    const target = action.target;
    const capturedAt = session.observations.get(target.observationId);
    if (capturedAt === undefined)
      return interactionError(
        'target_changed',
        'quoted observation is no longer live — re-observe',
        false
      );
    if (action.kind === 'pointer' || action.kind === 'drag') {
      if (capturedAt !== session.surfaceRevision || target.revision !== session.surfaceRevision)
        return interactionError(
          'observation_stale',
          'the surface changed since this observation — pixel actions need the current frame',
          false
        );
      const capture = session.captures.get(action.frameRef);
      if (!capture)
        return interactionError(
          'target_changed',
          'frame capture no longer live — re-observe for a fresh image part',
          false
        );
      if (capture.displayOnly)
        return interactionError(
          'observation_stale',
          'preview frames must be freshly grounded before input',
          false
        );
      if (capture.transformRevision !== action.transformRevision)
        return interactionError(
          'observation_stale',
          'coordinate transform superseded — the frame was resized/recaptured',
          false
        );
      if (capture.windowId === null)
        return interactionError(
          'capability_unavailable',
          'pixel actions need a window-scoped frame capture in this slice — desktop-scope captures are observation-only',
          false
        );
      return null;
    }
    if (
      (action.kind === 'key' || (action.kind === 'set_text' && action.mode === 'append')) &&
      !session.elements.has(target.targetRef)
    ) {
      // Keys may address the surface itself (focused window/desktop).
      const surfaceRef =
        session.windowId !== null ? `win:${session.pid}:${session.windowId}` : 'desktop';
      if (target.targetRef === surfaceRef && capturedAt === target.revision) return null;
    }
    const entry = session.elements.get(target.targetRef);
    if (!entry)
      return interactionError(
        'target_changed',
        'element ref not in the live snapshot registry — re-observe',
        false
      );
    if (entry.revision !== target.revision)
      return interactionError(
        'observation_stale',
        'element was registered at an older surface revision — re-observe',
        false
      );
    return null;
  }

  private async dispatchAction(
    session: ResourceSession,
    action: SemanticAction
  ): Promise<{ effect: 'confirmed' | 'possible' }> {
    const pid = session.pid;
    const targetWindow = {
      pid: pid ?? undefined,
      window_id: session.windowId ?? undefined,
      delivery_mode: 'background'
    };
    switch (action.kind) {
      case 'switch_page':
      case 'respond_dialog':
        throw interactionError('capability_unavailable', 'browser action on native window', false);
      case 'activate': {
        const descriptor = this.descriptorOf(session, action.target.targetRef);
        const result = await this.expect(
          'click',
          { ...targetWindow, delivery_mode: 'background', element_token: descriptor.token },
          'activate refused'
        );
        return { effect: effectOf(unwrap(result)) };
      }
      case 'set_text': {
        if (
          action.mode === 'append' &&
          action.target.targetRef === `win:${session.pid}:${session.windowId}`
        ) {
          const result = await this.expect(
            'type_text',
            {
              target: { kind: 'window', pid, window_id: session.windowId },
              delivery_mode: 'background',
              text: action.text
            },
            'focused text input refused'
          );
          return { effect: effectOf(unwrap(result)) };
        }
        const descriptor = this.descriptorOf(session, action.target.targetRef);
        const result =
          action.mode === 'replace'
            ? await this.expect(
                'set_value',
                {
                  pid: pid ?? undefined,
                  window_id: session.windowId ?? undefined,
                  element_token: descriptor.token,
                  value: action.text
                },
                'set_text refused'
              )
            : await this.expect(
                'type_text',
                { ...targetWindow, element_token: descriptor.token, text: action.text },
                'set_text refused'
              );
        return { effect: effectOf(unwrap(result)) };
      }
      case 'select': {
        if (action.values.length > 1)
          throw interactionError(
            'capability_unavailable',
            'multi-value select is not implemented for native macOS surfaces',
            false
          );
        const descriptor = this.descriptorOf(session, action.target.targetRef);
        const result = await this.expect(
          'set_value',
          {
            pid: pid ?? undefined,
            window_id: session.windowId ?? undefined,
            element_token: descriptor.token,
            value: action.values[0]
          },
          'select refused'
        );
        return { effect: effectOf(unwrap(result)) };
      }
      case 'scroll': {
        const capture = action.at ? session.captures.get(action.at.frameRef) : undefined;
        if (action.at && (!capture || capture.windowId === null))
          throw interactionError('target_changed', 'frame not live', false);
        const target =
          action.at && capture
            ? {
                target: { kind: 'window', pid: capture.pid, window_id: capture.windowId },
                x: Math.round(action.at.x * capture.scale),
                y: Math.round(action.at.y * capture.scale)
              }
            : { element_token: this.descriptorOf(session, action.target.targetRef).token };
        const direction =
          action.axis === 'y'
            ? action.delta < 0
              ? 'up'
              : 'down'
            : action.delta < 0
              ? 'left'
              : 'right';
        const amount = Math.min(
          50,
          Math.max(1, Math.ceil(Math.abs(action.delta) / PIXELS_PER_NOTCH))
        );
        const result = await this.expect(
          'scroll',
          {
            ...(action.at ? { delivery_mode: 'background' } : targetWindow),
            ...target,
            direction,
            amount
          },
          'scroll refused'
        );
        return { effect: effectOf(unwrap(result)) };
      }
      case 'key': {
        for (const token of action.keys) {
          const parsed = parseKeyToken(token);
          await this.expect(
            parsed.tool,
            {
              target: { kind: 'window', pid, window_id: session.windowId },
              delivery_mode: 'foreground',
              ...parsed.args
            },
            `key ${token} refused`
          );
        }
        // A chord has no driver read-back — honest 'possible'.
        return { effect: 'possible' };
      }
      case 'pointer': {
        const capture = session.captures.get(action.frameRef);
        if (!capture || capture.windowId === null)
          throw interactionError('target_changed', 'frame not live', false);
        const result = await this.expect(
          'click',
          {
            target: { kind: 'window', pid: capture.pid, window_id: capture.windowId },
            delivery_mode: 'background',
            x: Math.round(action.x * capture.scale),
            y: Math.round(action.y * capture.scale),
            count: action.action === 'double_click' ? 2 : 1,
            button: 'left',
            ...(capture.captureId !== undefined ? { capture_id: capture.captureId } : {})
          },
          'pointer refused'
        );
        return { effect: effectOf(unwrap(result)) };
      }
      case 'drag': {
        const capture = session.captures.get(action.frameRef);
        if (!capture || capture.windowId === null)
          throw interactionError('target_changed', 'frame not live', false);
        const result = await this.expect(
          'drag',
          {
            pid: pid ?? undefined,
            window_id: capture.windowId,
            from_x: Math.round(action.from.x * capture.scale),
            from_y: Math.round(action.from.y * capture.scale),
            to_x: Math.round(action.to.x * capture.scale),
            to_y: Math.round(action.to.y * capture.scale),
            // macOS has no background drag — the driver refuses it
            // (background_unavailable) and so do we, explicitly.
            delivery_mode: 'foreground'
          },
          'drag refused'
        );
        return { effect: effectOf(unwrap(result)) };
      }
    }
  }

  private descriptorOf(session: ResourceSession, targetRef: string): ElementDescriptor {
    const entry = session.elements.get(targetRef);
    if (!entry) throw interactionError('target_changed', 'element ref not live', false);
    return entry.descriptor;
  }
}

/** Driver frame field: {x, y, w, h} (or width/height) → contract box. */
function frameOf(
  value: unknown
): { x: number; y: number; width: number; height: number } | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  const x = numberOr(record['x'], null);
  const y = numberOr(record['y'], null);
  const width = numberOr(record['width'] ?? record['w'], null);
  const height = numberOr(record['height'] ?? record['h'], null);
  if (x === null || y === null || width === null || height === null) return undefined;
  // Contract boxes are min-0; a negative-coordinates frame (secondary display
  // left of the main one) is dropped rather than clamped into a lie.
  if (x < 0 || y < 0 || width < 0 || height < 0) return undefined;
  if (x > 100_000 || y > 100_000 || width > 32_768 || height > 32_768) return undefined;
  return { x, y, width, height };
}

/** Global screen-point frame → window-local logical box (drop if outside). */
function rebase(
  frame: { x: number; y: number; width: number; height: number } | undefined,
  windowBounds: { x: number; y: number; width: number; height: number } | undefined
): { x: number; y: number; width: number; height: number } | undefined {
  if (frame === undefined) return undefined;
  if (windowBounds === undefined) return frame;
  const x = frame.x - windowBounds.x;
  const y = frame.y - windowBounds.y;
  if (x < 0 || y < 0) return undefined;
  return { x, y, width: frame.width, height: frame.height };
}

/** KeeCo key token ("Ctrl+A", "Enter") → driver press_key/hotkey args. */
function parseKeyToken(token: string): {
  tool: 'press_key' | 'hotkey';
  args: Record<string, unknown>;
} {
  const segments = token.split('+');
  const raw = segments[segments.length - 1] ?? '';
  const aliases: Record<string, string> = {
    Enter: 'return',
    Backspace: 'delete',
    ArrowUp: 'up',
    ArrowDown: 'down',
    ArrowLeft: 'left',
    ArrowRight: 'right'
  };
  const main = aliases[raw] ?? raw;
  const modifiers = segments.slice(0, -1).map(normalizeModifier);
  if (raw === 'Delete') return { tool: 'hotkey', args: { keys: [...modifiers, 'fn', 'delete'] } };
  if (modifiers.length === 0) return { tool: 'press_key', args: { key: main.toLowerCase() } };
  return { tool: 'hotkey', args: { keys: [...modifiers, main.toLowerCase()] } };
}

function normalizeModifier(modifier: string): string {
  const lower = modifier.toLowerCase();
  if (lower === 'alt') return 'option';
  if (lower === 'meta' || lower === 'cmd' || lower === 'command') return 'cmd';
  if (lower === 'control') return 'ctrl';
  return lower;
}
