import type { NativeModelRequest } from '@keeco/agent-protocol';
import type { ModelUnitUsage } from '@keeco/contracts/model-usage';

/** Only request quantities with a verifiable bound may reserve unit prices. */
export function estimateNativeUnitUsage(request: NativeModelRequest): ModelUnitUsage[] | undefined {
  if (
    ['video.generations', 'omniroute.video-job', 'runway.video'].includes(request.protocol) &&
    !(request.body instanceof FormData)
  ) {
    const seconds = Number(request.body['seconds']);
    if (Number.isSafeInteger(seconds) && seconds >= 1 && seconds <= 30)
      return [{ unit: 'video-second', quantity: String(seconds) }];
  }
  if (request.protocol.startsWith('openai.images.')) {
    const raw = request.body instanceof FormData ? request.body.get('n') : request.body['n'];
    const count = raw == null ? 1 : Number(raw);
    if (!Number.isSafeInteger(count) || count < 1 || count > 10) return undefined;
    return [{ unit: 'image', quantity: String(count) }];
  }
  if (
    request.protocol === 'openai.audio.speech' &&
    !(request.body instanceof FormData) &&
    typeof request.body['input'] === 'string'
  )
    return [{ unit: 'character', quantity: String([...request.body['input']].length) }];
  return undefined;
}
