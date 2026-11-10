import {
  mobileDeviceQuerySchema,
  mobileDeviceQueryResultSchema,
  mobileDeviceStatusSchema
} from '@keeco/contracts/mobile-device-execution';
import {
  deviceExecutionDescriptionSchema,
  deviceExecutionEventSchema,
  parseDeviceExecutionJson,
  type TrustedDeviceExecutionFacility
} from '../src/trusted-device-execution.js';

/** Read-only, bounded lane. Authorization belongs to the original application authority in the caller. */
export class DeviceQueryClient {
  private readonly pending = new Map<
    number,
    { epoch: string; resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  private unsubscribe: (() => void) | undefined;
  private lastHandle = 0;
  private broken = false;
  constructor(private readonly facility: TrustedDeviceExecutionFacility) {}
  control(operation: 'status' | 'request-permission' | 'disconnect' | 'suspend') {
    if (!this.facility.control) throw new Error('device_query_unsupported');
    if (operation === 'disconnect' || operation === 'suspend') this.cancel();
    return mobileDeviceStatusSchema.parse(
      parseDeviceExecutionJson(this.facility.control(operation))
    );
  }
  private description() {
    if (this.broken) throw new Error('device_query_protocol_invalid');
    const description = deviceExecutionDescriptionSchema.parse(
      parseDeviceExecutionJson(this.facility.describe())
    );
    if (!description.readQueries) throw new Error('device_query_unavailable');
    return description;
  }
  async query(raw: unknown, authorize: () => Promise<void>, signal: AbortSignal) {
    const query = mobileDeviceQuerySchema.parse(raw);
    if (signal.aborted) throw new Error('device_query_cancelled');
    const epoch = this.description().incarnation;
    await authorize();
    if (this.description().incarnation !== epoch || signal.aborted)
      throw new Error('device_query_stale');
    if (this.pending.size >= 8) throw new Error('device_query_busy');
    this.unsubscribe ??= this.facility.subscribe((raw) => {
      try {
        const event = deviceExecutionEventSchema.parse(parseDeviceExecutionJson(raw));
        const call = this.pending.get(event.handle);
        if (!call || call.epoch !== event.incarnation) return;
        if (event.kind === 'result') call.resolve(event.value);
        else call.reject(new Error(`device_query_${event.code}`));
      } catch {
        this.broken = true;
        for (const call of this.pending.values())
          call.reject(new Error('device_query_protocol_invalid'));
      }
    });
    let handle = 0;
    let reject!: (error: Error) => void;
    const onAbort = () => {
      this.facility.cancel(handle);
      reject(new Error('device_query_cancelled'));
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await new Promise<unknown>((resolve, fail) => {
        reject = fail;
        handle = this.facility.submit(
          JSON.stringify({ operation: 'query', incarnation: epoch, timeoutMs: 5000, query })
        );
        if (!Number.isSafeInteger(handle) || handle <= this.lastHandle)
          throw new Error('device_query_invalid_handle');
        this.lastHandle = handle;
        this.pending.set(handle, { epoch, resolve, reject: fail });
        signal.addEventListener('abort', onAbort, { once: true });
        timer = setTimeout(() => {
          this.facility.cancel(handle);
          fail(new Error('device_query_timeout'));
        }, 5000);
        if (signal.aborted) onAbort();
      });
      const result = mobileDeviceQueryResultSchema.parse(response);
      if (
        result.kind !== query.kind ||
        (query.kind === 'package-info' &&
          result.kind === 'package-info' &&
          JSON.stringify(result.packages.map((p) => p.packageName)) !==
            JSON.stringify(query.packages))
      )
        throw new Error('device_query_scope_mismatch');
      await authorize();
      if (signal.aborted || this.description().incarnation !== epoch)
        throw new Error('device_query_stale');
      return result;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      this.pending.delete(handle);
      if (handle > 0) this.facility.cancel(handle);
    }
  }
  cancel() {
    for (const [handle, call] of this.pending) {
      try {
        this.facility.cancel(handle);
      } finally {
        call.reject(new Error('device_query_cancelled'));
      }
    }
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }
}
