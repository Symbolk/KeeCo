import type { ModelUnitUsage } from '@keeco/contracts/model-usage';
import { readPath, readStringPath, isDoneStatus } from '../omniroute/video/job-values.js';
import { ProviderHttpError } from './errors.js';

export interface VideoInput {
  model: string;
  prompt: string;
  seconds: number;
  size: string;
  /** A bounded inline image, materialized by the gateway before submission. */
  image?: { type: 'base64'; media_type: string; data: string };
}
const invalid = (): never => {
  throw new ProviderHttpError(
    'provider_unsupported_protocol',
    400,
    'Invalid video input or unsupported provider parameters'
  );
};
export function validateVideoInput(raw: Record<string, unknown>): VideoInput {
  if (
    Object.keys(raw).some(
      (key) => !['model', 'prompt', 'seconds', 'size', 'image'].includes(key)
    ) ||
    typeof raw['model'] !== 'string' ||
    !raw['model'].trim() ||
    raw['model'].length > 512 ||
    typeof raw['prompt'] !== 'string' ||
    !raw['prompt'].trim() ||
    raw['prompt'].length > 26000 ||
    !Number.isSafeInteger(raw['seconds']) ||
    Number(raw['seconds']) < 1 ||
    Number(raw['seconds']) > 30 ||
    typeof raw['size'] !== 'string' ||
    !/^\d{3,4}x\d{3,4}$/.test(raw['size'])
  )
    invalid();
  const image = raw['image'] as VideoInput['image'];
  if (
    image &&
    (image.type !== 'base64' ||
      !['image/jpeg', 'image/png', 'image/webp'].includes(image.media_type) ||
      typeof image.data !== 'string' ||
      image.data.length > 8 * 1024 * 1024 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(image.data) ||
      !image.data.length)
  )
    invalid();
  return {
    model: String(raw['model']),
    prompt: String(raw['prompt']),
    seconds: Number(raw['seconds']),
    size: String(raw['size']),
    ...(image ? { image } : {})
  };
}

export function videoCanCancel(protocol: string): boolean {
  return protocol === 'runway.video';
}
export function videoHeaders(protocol: string): Record<string, string> {
  return protocol === 'runway.video' ? { 'X-Runway-Version': '2024-11-06' } : {};
}
/** @omniroute Adapted sora-job submit/status/content contract, without its in-request polling loop.
 * The compatible JSON task protocol is explicit; it does not claim availability of OpenAI Sora.
 */
export function prepareVideoSubmit(
  protocol: string,
  model: string,
  input: VideoInput
): { path: string; body: Record<string, unknown> } {
  if (protocol === 'omniroute.video-job') {
    if (input.image) invalid();
    return {
      path: '/videos',
      body: { model, prompt: input.prompt, seconds: String(input.seconds), size: input.size }
    };
  }
  if (protocol === 'runway.video')
    return {
      path: input.image ? '/image_to_video' : '/text_to_video',
      body: {
        model,
        promptText: input.prompt,
        duration: input.seconds,
        ratio: input.size.replace('x', ':'),
        ...(input.image
          ? { promptImage: `data:${input.image.media_type};base64,${input.image.data}` }
          : {})
      }
    };
  return invalid();
}
export function videoTaskPath(protocol: string, taskId: string): string {
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(taskId))
    throw new ProviderHttpError('provider_invalid_response', 502, 'Invalid video task identity');
  return `${protocol === 'runway.video' ? '/tasks' : '/videos'}/${taskId}`;
}
export type VideoObservation = {
  taskId: string;
  state: 'running' | 'succeeded' | 'failed' | 'cancelled';
  progress: number | null;
  result?: { kind: 'provider-content' } | { kind: 'public-url'; url: string };
  measurements?: ModelUnitUsage[];
};
export function parseVideoObservation(
  protocol: string,
  raw: unknown,
  expectedId?: string
): VideoObservation {
  const id = readStringPath(raw, 'id');
  if (!id || (expectedId && expectedId !== id))
    throw new ProviderHttpError('provider_invalid_response', 502, 'Video task identity mismatch');
  videoTaskPath(protocol, id);
  const status = readStringPath(raw, 'status');
  if (!status)
    throw new ProviderHttpError('provider_invalid_response', 502, 'Missing video task status');
  const normalized = status.toLowerCase();
  const done = isDoneStatus(status, ['completed', 'succeeded'], ['failed', 'expired']);
  const state = ['canceled', 'cancelled'].includes(normalized)
    ? 'cancelled'
    : done === 'done'
      ? 'succeeded'
      : done === 'failed'
        ? 'failed'
        : 'running';
  const progress = readPath(raw, 'progress');
  // Only upstream-reported usage is a receipt; requested duration is merely a reservation.
  const duration = readPath(raw, 'usage.video_seconds');
  const measurements: ModelUnitUsage[] = [];
  if (
    (typeof duration === 'number' || typeof duration === 'string') &&
    /^\d+(?:\.\d{1,6})?$/.test(String(duration)) &&
    Number(duration) <= 86400
  )
    measurements.push({ unit: 'video-second', quantity: String(duration) });
  if (state === 'succeeded') measurements.push({ unit: 'request', quantity: '1' });
  let result: VideoObservation['result'];
  if (state === 'succeeded') {
    const url = readStringPath(raw, protocol === 'runway.video' ? 'output.0' : 'url');
    if (url) {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        throw new ProviderHttpError('provider_invalid_response', 502, 'Invalid video result');
      }
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash)
        throw new ProviderHttpError('provider_invalid_response', 502, 'Unsafe video result URL');
      result = { kind: 'public-url', url };
    } else if (protocol === 'omniroute.video-job') result = { kind: 'provider-content' };
    else throw new ProviderHttpError('provider_invalid_response', 502, 'Missing video result');
  }
  return {
    taskId: id,
    state,
    progress:
      typeof progress === 'number' && Number.isFinite(progress)
        ? Math.min(100, Math.max(0, progress))
        : null,
    ...(result ? { result } : {}),
    ...(measurements.length ? { measurements } : {})
  };
}
