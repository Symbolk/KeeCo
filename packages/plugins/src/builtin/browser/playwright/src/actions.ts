/**
 * Semantic action execution (WP05, design §8.4/§10.2).
 *
 * Every action re-resolves its target at execution time: role/name-first
 * locating on the live frame, structural/stable fallbacks recorded at
 * capture, ambiguity and misses refused with the canonical reobserve lane —
 * never guessed, never "closest match". No model-supplied script ever runs:
 * there is no evaluate() on any model-reachable path here.
 *
 * Postconditions that CAN be checked cheaply are checked (set_text/select
 * read back), so receipts carry honest effect/verification facts (§9.3).
 */

import type { Locator, Page } from 'playwright';
import {
  interactionError,
  type ActionReceipt,
  type SemanticAction,
  type WaitRequest
} from '@keeco/interaction-contracts';
import type { WaitResult } from '@keeco/interaction-runtime';
import type { TargetRegistry, TargetResolution } from './targets.js';

/** Playwright's closed role vocabulary — descriptors store the same tokens. */
type AriaRole = Parameters<Locator['getByRole']>[0];

/** Locating outcome — the error already carries the canonical recovery. */
export type LocateOutcome =
  | { locator: Locator }
  | { ambiguous: true; tried: string[] }
  | { miss: true; tried: string[] }
  | { error: ReturnType<typeof interactionError> };

/**
 * Role/name-first resolution (§10.2). Structural and stable selectors are
 * capture-time facts recorded by the provider, tried in order of stability;
 * the first candidate that matches exactly one live element wins. Ambiguity
 * is never resolved by picking — it is surfaced for a fresh observation.
 */
export async function locateElement(
  resolution: Extract<TargetResolution, { resolved: true }>
): Promise<LocateOutcome> {
  const { element, surface } = resolution;
  const descriptor = element.descriptor;
  const candidates: Array<{ how: string; locator: Locator }> = [];
  if (descriptor.name) {
    candidates.push({
      how: 'role+name',
      locator: surface.frame.getByRole(descriptor.role as AriaRole, {
        name: descriptor.name,
        exact: false
      })
    });
  }
  if (descriptor.stableFallback)
    candidates.push({ how: 'stable', locator: surface.frame.locator(descriptor.stableFallback) });
  if (descriptor.structuralPath)
    candidates.push({
      how: 'structural',
      locator: surface.frame.locator(descriptor.structuralPath)
    });
  if (candidates.length === 0)
    return {
      error: interactionError(
        'target_changed',
        'element descriptor has no usable locator; reobserve',
        false
      )
    };
  let sawAmbiguous = false;
  const tried: string[] = [];
  for (const candidate of candidates) {
    const count = await candidate.locator.count().catch(() => 0);
    tried.push(candidate.how);
    if (count === 1) return { locator: candidate.locator };
    if (count > 1) sawAmbiguous = true;
  }
  return sawAmbiguous ? { ambiguous: true, tried } : { miss: true, tried };
}

/** Resolve + locate + pre-action visibility/enablement in one discipline. */
export async function resolveForAction(
  registry: TargetRegistry,
  action: SemanticAction,
  currentObservationRevision: number
): Promise<{ locator: Locator; page: Page } | { error: ReturnType<typeof interactionError> }> {
  const resolution = registry.resolve(action.target, currentObservationRevision);
  if (!resolution.resolved) return { error: resolution.error };
  const located = await locateElement(resolution);
  if ('error' in located) return located;
  if ('ambiguous' in located)
    return {
      error: interactionError(
        'target_changed',
        `descriptor matches multiple elements (${located.tried.join(',')}); reobserve`,
        false
      )
    };
  if ('miss' in located)
    return {
      error: interactionError(
        'target_changed',
        `element no longer matches its descriptor (${located.tried.join(',')}); reobserve`,
        false
      )
    };
  const visible = await located.locator.isVisible().catch(() => false);
  if (!visible)
    return {
      error: interactionError(
        'target_changed',
        'element is not visible; reobserve after the page settles',
        false
      )
    };
  return { locator: located.locator, page: resolution.surface.page };
}

/** Translate our key tokens (^=Control on macOS notation) to Playwright keys. */
export function toPlaywrightKey(token: string): string {
  if (token.startsWith('^')) return `Control+${token.slice(1)}`;
  return token;
}

export interface ActInput {
  readonly registry: TargetRegistry;
  readonly action: SemanticAction;
  readonly operationId: string;
  /** Revision of the observation the act request was validated against. */
  readonly currentObservationRevision: number;
  readonly signal: AbortSignal;
}

export type ActOutcome =
  | { receipt: ActionReceipt }
  | { error: ReturnType<typeof interactionError>; effectHappened: boolean };

/** Execute one semantic action against the live browser. */
export async function executeAction(input: ActInput): Promise<ActOutcome> {
  input.signal.throwIfAborted();
  const { registry, action } = input;
  if (
    action.kind === 'pointer' ||
    action.kind === 'drag' ||
    (action.kind === 'scroll' && action.at)
  ) {
    return executeCoordinateAction(input);
  }
  // Explicit surface input uses the focused element of this exact live page.
  if (
    (action.kind === 'key' ||
      action.kind === 'scroll' ||
      (action.kind === 'set_text' && action.mode === 'append')) &&
    action.target.targetRef.startsWith('frame:')
  ) {
    const surface = registry
      .listSurfaces()
      .find((row) => `frame:${row.frameToken}` === action.target.targetRef);
    if (
      !surface ||
      surface.frame.isDetached() ||
      action.target.revision !== input.currentObservationRevision ||
      registry.revision !== action.target.revision
    )
      return {
        error: interactionError('observation_stale', 'focused page changed; reobserve', false),
        effectHappened: false
      };
    try {
      if (action.kind === 'key')
        for (const key of action.keys) await surface.page.keyboard.press(toPlaywrightKey(key));
      else if (action.kind === 'scroll')
        await surface.page.mouse.wheel(
          action.axis === 'x' ? action.delta : 0,
          action.axis === 'y' ? action.delta : 0
        );
      else await surface.page.keyboard.insertText(action.text);
      return {
        receipt: {
          operationId: input.operationId,
          execution: 'completed',
          effect: 'possible',
          verification: 'not_checked',
          attachmentIds: []
        }
      };
    } catch (error) {
      return {
        error: interactionError('target_changed', bounded(error), false),
        effectHappened: true
      };
    }
  }
  const resolved = await resolveForAction(registry, action, input.currentObservationRevision);
  if ('error' in resolved) return { error: resolved.error, effectHappened: false };
  const { locator, page } = resolved;
  const base = {
    operationId: input.operationId,
    attachmentIds: []
  };
  try {
    switch (action.kind) {
      case 'activate': {
        await locator.click({ timeout: 10_000 });
        return {
          receipt: {
            ...base,
            execution: 'completed',
            effect: 'possible',
            verification: 'not_checked'
          }
        };
      }
      case 'set_text': {
        if (action.mode === 'replace') {
          await locator.fill(action.text, { timeout: 10_000 });
        } else {
          await locator.focus({ timeout: 10_000 });
          await page.keyboard.insertText(action.text);
        }
        // Read-back verification: the effect (text present) is confirmable.
        const value = await locator.inputValue({ timeout: 5_000 }).catch(() => null);
        const verified =
          value !== null &&
          (action.mode === 'replace'
            ? value === action.text
            : value.endsWith(action.text.slice(-Math.min(action.text.length, 200))));
        return {
          receipt: {
            ...base,
            execution: 'completed',
            effect: verified ? 'confirmed' : 'possible',
            verification: value === null ? 'inconclusive' : verified ? 'passed' : 'failed'
          }
        };
      }
      case 'select': {
        await locator.selectOption([...action.values], { timeout: 10_000 });
        const selected = await locator
          .inputValue({ timeout: 5_000 })
          .then((value) => [value])
          .catch(() => [] as string[]);
        const verified = action.values.every((value) => selected.includes(value));
        return {
          receipt: {
            ...base,
            execution: 'completed',
            effect: verified ? 'confirmed' : 'possible',
            verification: verified ? 'passed' : 'inconclusive'
          }
        };
      }
      case 'scroll': {
        const box = await locator.boundingBox({ timeout: 5_000 });
        if (box) {
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        }
        await page.mouse.wheel(
          action.axis === 'x' ? action.delta : 0,
          action.axis === 'y' ? action.delta : 0
        );
        return {
          receipt: {
            ...base,
            execution: 'completed',
            effect: 'confirmed',
            verification: 'not_checked'
          }
        };
      }
      case 'key': {
        await locator.focus({ timeout: 10_000 });
        for (const token of action.keys) await page.keyboard.press(toPlaywrightKey(token));
        return {
          receipt: {
            ...base,
            execution: 'completed',
            effect: 'possible',
            verification: 'not_checked'
          }
        };
      }
      default: {
        action satisfies never;
        return {
          error: interactionError('capability_unavailable', 'unsupported action', false),
          effectHappened: false
        };
      }
    }
  } catch (error) {
    return {
      error: interactionError(
        'target_changed',
        `action failed after dispatch: ${bounded(error)}`,
        false
      ),
      // The input may have reached the page before the failure surfaced.
      effectHappened: true
    };
  }
}

/**
 * Coordinate actions (pointer/drag): valid only against the exact frame
 * capture and transform revision they were read from (§8.4). Any resize or
 * navigation since invalidates them — checked BEFORE the mouse moves.
 */
async function executeCoordinateAction(input: ActInput): Promise<ActOutcome> {
  const { action, registry } = input;
  if (
    action.kind !== 'pointer' &&
    action.kind !== 'drag' &&
    !(action.kind === 'scroll' && action.at)
  )
    return {
      error: interactionError('capability_unavailable', 'not a coordinate action', false),
      effectHappened: false
    };
  const page = registry.listSurfaces()[0]?.page;
  if (!page)
    return {
      error: interactionError('target_changed', 'no live surface for coordinate input', false),
      effectHappened: false
    };
  const currentRevision = registry.revision;
  // The coordinate transform revision must still be the current revision.
  if (
    (action.kind === 'scroll' ? action.at!.transformRevision : action.transformRevision) !==
    currentRevision
  )
    return {
      error: interactionError(
        'observation_stale',
        'viewport/transform changed since the frame capture; reobserve',
        false
      ),
      effectHappened: false
    };
  try {
    if (action.kind === 'scroll') {
      await page.mouse.move(action.at!.x, action.at!.y);
      await page.mouse.wheel(
        action.axis === 'x' ? action.delta : 0,
        action.axis === 'y' ? action.delta : 0
      );
    } else if (action.kind === 'pointer') {
      if (action.action === 'double_click') await page.mouse.dblclick(action.x, action.y);
      else await page.mouse.click(action.x, action.y);
    } else {
      await page.mouse.move(action.from.x, action.from.y);
      await page.mouse.down();
      await page.mouse.move(action.to.x, action.to.y, { steps: 8 });
      await page.mouse.up();
    }
    return {
      receipt: {
        operationId: input.operationId,
        execution: 'completed',
        effect: 'possible',
        verification: 'not_checked',
        attachmentIds: []
      }
    };
  } catch (error) {
    return {
      error: interactionError(
        'target_changed',
        `coordinate action failed: ${bounded(error)}`,
        false
      ),
      effectHappened: true
    };
  }
}

/**
 * Bounded wait on explicit conditions (§8.1) — never an unbounded sleep.
 * `networkQuiet` reports live in-flight request count (provider-installed
 * tracker); without it network_quiet degrades to an honest timeout.
 */
export async function executeWait(
  page: Page,
  request: WaitRequest,
  options: {
    locate?: () => Promise<Locator | null>;
    networkQuiet?: () => number;
    pollMs?: number;
  } = {}
): Promise<WaitResult> {
  const timeout = request.timeoutMs;
  switch (request.condition) {
    case 'navigation_committed': {
      try {
        await page.waitForLoadState('domcontentloaded', { timeout });
        return { condition: request.condition, outcome: 'met' };
      } catch {
        return { condition: request.condition, outcome: 'timeout' };
      }
    }
    case 'network_quiet': {
      if (!options.networkQuiet) return { condition: request.condition, outcome: 'timeout' };
      // Quiet = zero in-flight requests held for one poll interval. The poll
      // is clamped to the budget so a short timeout still gets its checks.
      const poll = Math.min(options.pollMs ?? 250, Math.max(50, Math.floor(timeout / 4)));
      const deadline = Date.now() + timeout;
      let quietSince: number | null = null;
      while (Date.now() < deadline) {
        await page.waitForTimeout(Math.min(poll, Math.max(10, deadline - Date.now())));
        if (options.networkQuiet() === 0) {
          quietSince ??= Date.now();
          if (Date.now() - quietSince >= poll)
            return { condition: request.condition, outcome: 'met' };
        } else {
          quietSince = null;
        }
      }
      return { condition: request.condition, outcome: 'timeout' };
    }
    case 'target_visible':
    case 'target_gone': {
      const locator = options.locate ? await options.locate() : null;
      if (!locator) return { condition: request.condition, outcome: 'timeout' };
      try {
        await locator.waitFor({
          state: request.condition === 'target_visible' ? 'visible' : 'hidden',
          timeout
        });
        return { condition: request.condition, outcome: 'met' };
      } catch {
        return { condition: request.condition, outcome: 'timeout' };
      }
    }
    case 'value_changed':
    case 'download_finished': {
      // These conditions are completed by the service layer with its own
      // value/download registry; without one they are honest timeouts.
      return { condition: request.condition, outcome: 'timeout' };
    }
  }
}

function bounded(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.slice(0, 200);
}
