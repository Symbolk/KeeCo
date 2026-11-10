import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import { deviceFrameSchema, type DeviceFrame } from './device-execution-media.js';
import {
  actionReceiptSchema,
  observationSchema,
  closeReceiptSchema,
  resourceBindingSchema,
  type ResourceBinding,
  type ProviderCapabilities
} from '@keeco/interaction-contracts';
import type {
  Provider,
  TrustedResourceSpec,
  TrustedExecutionEnvelope,
  ObserveRequest,
  ValidatedAction
} from '@keeco/interaction-runtime';
import {
  deviceExecutionDescriptionSchema,
  deviceExecutionRequestSchema,
  deviceExecutionEventSchema,
  parseDeviceExecutionJson,
  DEVICE_EXECUTION_MAX_PENDING,
  type DeviceExecutionRequest,
  type HumanDeviceEnvelope,
  type TrustedDeviceExecutionFacility
} from '../src/trusted-device-execution.js';

interface Pending {
  incarnation: string;
  resolve(value: unknown): void;
  reject(error: Error): void;
}
export interface DeviceExecutionProviderOptions {
  facility?: TrustedDeviceExecutionFacility;
  /** Trusted host target, not a package name received from UI or a model. */
  attachEndpointRef?: string;
  /** Original application + run/resource/lease authority, re-read at dispatch and publication.
   * Omitted until that authority is mounted: native presence alone never enables execution. */
  authorize?: (request: DeviceExecutionRequest, stage: 'node-execute' | 'publish') => Promise<void>;
  now?: () => number;
  importFrame?: (
    request: DeviceExecutionRequest,
    frame: DeviceFrame,
    authorize: () => Promise<void>
  ) => Promise<string>;
}

/** Android adapter only; no Cordis root, Node dependency, business DB or grant cache. */
export class DeviceExecutionProvider implements Provider {
  private closed = false;
  private unsubscribe: (() => void) | undefined;
  private readonly pending = new Map<number, Pending>();
  private lastHandle = 0;
  private submission = 0;
  private readonly unconfirmed = new Map<number, string>();
  private incarnation?: string;
  private readonly live = new Map<string, ResourceBinding>();
  constructor(private readonly options: DeviceExecutionProviderOptions) {}

  private description() {
    const facility = this.options.facility;
    if (
      !facility ||
      typeof facility.submit !== 'function' ||
      typeof facility.cancel !== 'function' ||
      typeof facility.subscribe !== 'function'
    )
      throw new Error('device_execution_facility_missing');
    return deviceExecutionDescriptionSchema.parse(parseDeviceExecutionJson(facility.describe()));
  }
  async describe(): Promise<ProviderCapabilities> {
    let reason = 'device_execution_facility_missing';
    try {
      const description = this.description();
      if (
        !this.closed &&
        this.options.authorize &&
        this.options.attachEndpointRef &&
        description.capabilities.permissionStates.every(({ state }) =>
          ['granted', 'not_applicable'].includes(state)
        )
      )
        return description.capabilities;
      reason = this.closed ? 'device_execution_closed' : 'device_execution_authority_unavailable';
    } catch {
      /* Optional/unknown facility cannot prevent the rest of the host from starting. */
    }
    return {
      protocolVersion: { major: 1, minor: 0 },
      providerId: 'android-device',
      providerVersion: '1.0.0',
      surfaceKinds: ['mobile-screen'],
      observationModes: [],
      actions: [],
      executionModes: [],
      backgroundActions: [],
      viewTransports: ['none'],
      fileTransfer: { upload: false, download: false },
      inputModalities: [],
      platform: { os: 'android', arch: 'arm64' },
      permissionStates: [],
      available: false,
      availabilityReason: reason
    };
  }
  private receive(raw: string) {
    try {
      const event = deviceExecutionEventSchema.parse(parseDeviceExecutionJson(raw));
      const pending = this.pending.get(event.handle);
      if (!pending || event.incarnation !== pending.incarnation) return;
      if (event.kind === 'error') pending.reject(new Error(`device_execution_${event.code}`));
      else pending.resolve(event.value);
    } catch {
      // Malformed native evidence invalidates this adapter, never the entire JS realm.
      this.closed = true;
      for (const pending of this.pending.values())
        pending.reject(new Error('device_execution_protocol_invalid'));
    }
  }
  private async dispatch(
    input: DeviceExecutionRequest,
    signal?: AbortSignal
  ): Promise<{ value: unknown; handle: number }> {
    const request = deviceExecutionRequestSchema.parse(input);
    signal?.throwIfAborted();
    if (this.closed && request.operation !== 'close') throw new Error('device_execution_closed');
    if (!this.options.authorize) throw new Error('device_execution_authority_unavailable');
    await this.options.authorize(request, 'node-execute');
    signal?.throwIfAborted();
    if (this.closed && request.operation !== 'close') throw new Error('device_execution_closed');
    const description = this.description();
    if (
      description.incarnation !== request.incarnation ||
      (this.incarnation && this.incarnation !== description.incarnation)
    )
      throw new Error('device_execution_stale_incarnation');
    if (
      request.operation !== 'close' &&
      description.capabilities.permissionStates.some(
        ({ state }) => !['granted', 'not_applicable'].includes(state)
      )
    )
      throw new Error('device_execution_permission_missing');
    if (!description.capabilities.available && request.operation !== 'close')
      throw new Error('device_execution_unavailable');
    if (this.pending.size >= DEVICE_EXECUTION_MAX_PENDING)
      throw new Error('device_execution_queue_full');
    const now = this.options.now ?? Date.now;
    const deadline = 'envelope' in request ? Date.parse(request.envelope.deadline) : now() + 5000;
    const remaining = deadline - now();
    if (remaining <= 0) throw new Error('device_execution_deadline');
    const raw = JSON.stringify(request);
    parseDeviceExecutionJson(raw);
    const facility = this.options.facility!;
    this.incarnation = description.incarnation;
    this.unsubscribe ??= facility.subscribe((event) => this.receive(event));
    const resourceId =
      request.operation === 'open'
        ? request.spec.resourceId
        : request.operation === 'act' || request.operation === 'human-act'
          ? request.envelope.binding.resourceId
          : request.binding.resourceId;
    const submission = --this.submission;
    this.unconfirmed.set(submission, resourceId);
    let handle: number;
    try {
      handle = facility.submit(raw);
    } catch (error) {
      this.closed = true;
      throw error;
    }
    if (!Number.isSafeInteger(handle) || handle <= this.lastHandle) {
      this.closed = true;
      throw new Error('device_execution_handle_invalid');
    }
    this.lastHandle = handle;
    this.unconfirmed.delete(submission);
    this.unconfirmed.set(handle, resourceId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abort: (() => void) | undefined;
    try {
      const value = await new Promise<unknown>((resolve, reject) => {
        this.pending.set(handle, { incarnation: description.incarnation, resolve, reject });
        abort = () => {
          try {
            facility.cancel(handle);
          } catch {
            /* Unknown stop state is retained. */
          } finally {
            reject(new Error('device_execution_stop_unconfirmed'));
          }
        };
        signal?.addEventListener('abort', abort, { once: true });
        timer = setTimeout(abort, Math.min(remaining, 10_000));
        if (signal?.aborted) abort();
      });
      if (this.description().incarnation !== description.incarnation)
        throw new Error('device_execution_stale_incarnation');
      signal?.throwIfAborted();
      if (now() >= deadline) throw new Error('device_execution_deadline');
      await this.options.authorize(request, 'publish');
      signal?.throwIfAborted();
      if (this.closed && request.operation !== 'close') throw new Error('device_execution_closed');
      if (now() >= deadline) throw new Error('device_execution_deadline');
      if (this.description().incarnation !== description.incarnation)
        throw new Error('device_execution_stale_incarnation');
      return { value, handle };
    } catch (error) {
      this.closed = true;
      throw error;
    } finally {
      this.pending.delete(handle);
      if (timer !== undefined) clearTimeout(timer);
      if (abort) signal?.removeEventListener('abort', abort);
    }
  }
  private protocolFailure(reason: string): never {
    this.closed = true;
    throw new Error(reason);
  }
  private parseResult<T>(schema: z.ZodType<T>, value: unknown): T {
    const result = schema.safeParse(value);
    if (!result.success) return this.protocolFailure('device_execution_result_invalid');
    return result.data;
  }
  async open(spec: TrustedResourceSpec, signal: AbortSignal, binding?: ResourceBinding) {
    if (
      spec.launchMode !== 'attach' ||
      !this.options.attachEndpointRef ||
      spec.attachEndpointRef !== this.options.attachEndpointRef
    )
      throw new Error('device_execution_attach_required');
    const description = this.description();
    if (
      spec.kind !== 'computer' ||
      spec.providerId !== description.capabilities.providerId ||
      spec.providerVersion !== description.capabilities.providerVersion
    )
      throw new Error('device_execution_binding_mismatch');
    const owned = resourceBindingSchema.parse(binding);
    if (
      owned.resourceId !== spec.resourceId ||
      owned.nodeId !== spec.nodeId ||
      owned.providerId !== spec.providerId ||
      owned.providerVersion !== spec.providerVersion
    )
      throw new Error('device_execution_binding_mismatch');
    // Preserve the authority-issued activation even when native open loses its reply.
    this.live.set(spec.resourceId, owned);
    const response = await this.dispatch(
      { operation: 'open', incarnation: description.incarnation, spec, binding: owned },
      signal
    );
    const result = this.parseResult(
      z.strictObject({ binding: resourceBindingSchema, handleRef: z.string().min(1).max(256) }),
      response.value
    );
    if (
      Object.entries(owned).some(
        ([key, value]) => result.binding[key as keyof ResourceBinding] !== value
      )
    )
      return this.protocolFailure('device_execution_binding_mismatch');
    this.unconfirmed.delete(response.handle);
    this.live.set(spec.resourceId, owned);
    return result;
  }
  async observe(
    binding: ResourceBinding,
    request: ObserveRequest,
    envelope: TrustedExecutionEnvelope,
    signal: AbortSignal
  ) {
    return this.observeExecution(binding, request, envelope, signal);
  }
  async observeHuman(
    binding: ResourceBinding,
    request: ObserveRequest,
    envelope: HumanDeviceEnvelope,
    signal: AbortSignal
  ) {
    return this.observeExecution(binding, request, envelope, signal);
  }
  private async observeExecution(
    binding: ResourceBinding,
    request: ObserveRequest,
    envelope: TrustedExecutionEnvelope | HumanDeviceEnvelope,
    signal: AbortSignal
  ) {
    const description = this.description();
    if (
      Object.entries(binding).some(
        ([key, value]) => envelope.binding[key as keyof ResourceBinding] !== value
      )
    )
      throw new Error('device_execution_binding_mismatch');
    if (request.modes.some((mode) => !description.capabilities.observationModes.includes(mode)))
      throw new Error('device_execution_unsupported');
    const response = await this.dispatch(
      'actor' in envelope
        ? {
            operation: 'human-observe',
            incarnation: description.incarnation,
            binding,
            request,
            envelope
          }
        : {
            operation: 'observe',
            incarnation: description.incarnation,
            binding,
            request,
            envelope
          },
      signal
    );
    let value = response.value;
    if (value && typeof value === 'object' && 'kind' in value && value.kind === 'device-frame') {
      const frame = this.parseResult(deviceFrameSchema, value);
      if (
        Object.entries(binding).some(
          ([key, item]) => frame.binding[key as keyof ResourceBinding] !== item
        ) ||
        Math.max(frame.widthPx, frame.heightPx) > (request.imageLongEdgePx ?? 1600)
      )
        return this.protocolFailure('device_execution_observation_mismatch');
      if (!this.options.importFrame)
        return this.protocolFailure('device_execution_media_unavailable');
      const nativeRequest = deviceExecutionRequestSchema.parse({
        operation: 'actor' in envelope ? 'human-observe' : 'observe',
        incarnation: description.incarnation,
        binding,
        request,
        envelope
      });
      const authorize = async () => {
        signal.throwIfAborted();
        if (
          this.closed ||
          this.description().incarnation !== description.incarnation ||
          (this.options.now ?? Date.now)() >= Date.parse(envelope.deadline)
        )
          throw new Error('device_execution_stale');
        await this.options.authorize!(nativeRequest, 'publish');
        signal.throwIfAborted();
      };
      const attachmentRef = await this.options.importFrame(nativeRequest, frame, authorize);
      await authorize();
      value = {
        observationId: newEntityId(),
        resourceId: binding.resourceId,
        activationId: binding.activationId,
        generation: binding.generation,
        capturedAt: frame.capturedAt,
        revision: frame.revision,
        targetRef: frame.targetRef,
        truncated: false,
        parts: [
          {
            mode: 'image',
            attachmentRef,
            frameRef: frame.frameRef,
            mimeType: frame.mimeType,
            byteSize: frame.byteSize,
            widthPx: frame.widthPx,
            heightPx: frame.heightPx,
            transform: {
              transformRevision: frame.revision,
              origin: { x: 0, y: 0 },
              scale: frame.widthPx / frame.logicalWidth,
              rotation: frame.rotation,
              capturedWidthPx: frame.widthPx,
              capturedHeightPx: frame.heightPx,
              logicalWidth: frame.logicalWidth,
              logicalHeight: frame.logicalHeight
            }
          }
        ]
      };
    }
    const observation = this.parseResult(observationSchema, value);
    if (
      observation.resourceId !== binding.resourceId ||
      observation.activationId !== binding.activationId ||
      observation.generation !== binding.generation ||
      observation.parts.some((part) => !request.modes.includes(part.mode))
    )
      return this.protocolFailure('device_execution_observation_mismatch');
    this.unconfirmed.delete(response.handle);
    return observation;
  }
  async act(validated: ValidatedAction, envelope: TrustedExecutionEnvelope, signal: AbortSignal) {
    return this.actExecution(validated, envelope, signal);
  }
  async actHuman(validated: ValidatedAction, envelope: HumanDeviceEnvelope, signal: AbortSignal) {
    return this.actExecution(validated, envelope, signal);
  }
  private async actExecution(
    validated: ValidatedAction,
    envelope: TrustedExecutionEnvelope | HumanDeviceEnvelope,
    signal: AbortSignal
  ) {
    const description = this.description();
    if (!description.capabilities.actions.includes(validated.action.kind))
      throw new Error('device_execution_unsupported');
    const response = await this.dispatch(
      'actor' in envelope
        ? {
            operation: 'human-act',
            incarnation: description.incarnation,
            action: validated.action,
            envelope
          }
        : {
            operation: 'act',
            incarnation: description.incarnation,
            action: validated.action,
            envelope
          },
      signal
    );
    const receipt = this.parseResult(actionReceiptSchema, response.value);
    if (receipt.operationId !== envelope.operationId)
      return this.protocolFailure('device_execution_receipt_mismatch');
    if (receipt.execution === 'unknown' || receipt.execution === 'interrupted') this.closed = true;
    else this.unconfirmed.delete(response.handle);
    return receipt;
  }
  async close(binding: ResourceBinding, reason: string) {
    const request = deviceExecutionRequestSchema.parse({
      operation: 'close',
      incarnation: this.incarnation ?? this.description().incarnation,
      binding,
      reason
    });
    let value: unknown;
    const cleanup = this.options.facility?.cleanupWindow;
    if (cleanup && this.incarnation && this.description().incarnation !== this.incarnation) {
      if (!this.options.authorize) throw new Error('device_execution_authority_unavailable');
      await this.options.authorize(request, 'node-execute');
      const until = Date.now() + 2000;
      for (;;) {
        const proof = z
          .strictObject({
            state: z.enum(['pending', 'gone', 'unknown']),
            binding: resourceBindingSchema.nullable()
          })
          .parse(parseDeviceExecutionJson(cleanup(JSON.stringify(binding))));
        if (
          proof.state === 'unknown' ||
          !proof.binding ||
          Object.entries(binding).some(
            ([key, item]) => proof.binding![key as keyof ResourceBinding] !== item
          )
        )
          throw new Error('device_execution_cleanup_unconfirmed');
        if (proof.state === 'gone') break;
        if (Date.now() >= until) throw new Error('device_execution_cleanup_unconfirmed');
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      await this.options.authorize(request, 'publish');
      value = {
        resourceId: binding.resourceId,
        activationId: binding.activationId,
        reason,
        cleanedUp: true,
        leftovers: []
      };
    } else value = (await this.dispatch(request)).value;
    const receipt = this.parseResult(closeReceiptSchema, value);
    if (receipt.resourceId !== binding.resourceId || receipt.activationId !== binding.activationId)
      return this.protocolFailure('device_execution_receipt_mismatch');
    if (receipt.cleanedUp && receipt.leftovers.length === 0) {
      this.live.delete(binding.resourceId);
      for (const [handle, resourceId] of this.unconfirmed)
        if (resourceId === binding.resourceId) this.unconfirmed.delete(handle);
    }
    return receipt;
  }
  async dispose() {
    this.closed = true;
    for (const [handle, pending] of this.pending) {
      try {
        this.options.facility?.cancel(handle);
      } catch {
        /* retain cleanup debt */
      }
      pending.reject(new Error('device_execution_stop_unconfirmed'));
    }
    // Let pending dispatch finally blocks remove their queue entries before cleanup.
    await Promise.resolve();
    let disposed = 0;
    for (const binding of [...this.live.values()]) {
      try {
        const receipt = await this.close(binding, 'host_shutdown');
        if (receipt.cleanedUp && !receipt.leftovers.length) disposed++;
      } catch {
        /* quarantine */
      }
    }
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    return {
      disposed,
      leftovers: new Set([...this.live.keys(), ...this.unconfirmed.values()]).size
    };
  }
}
