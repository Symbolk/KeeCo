import { VideoGateway, type VideoGatewayOptions } from '@keeco/model-gateway';
import {
  createNativeModelLifecycle,
  type GovernedNativeOptions
} from './model-operation-governance.js';

/** Same admission, quota holds, receipt ledger and traces as every native model operation. */
export function createGovernedVideoGateway(
  options: GovernedNativeOptions &
    Pick<VideoGatewayOptions, 'jobs' | 'artifacts' | 'authorizeDeferred' | 'now'>
): VideoGateway {
  return new VideoGateway({
    ...options,
    lifecycle: async (job, settling) =>
      createNativeModelLifecycle({
        ...options,
        durable: {
          eventId: job.eventId,
          reservationId: job.reservationId,
          startedAt: job.createdAt,
          resuming: settling,
          settling
        }
      })(
        job.binding,
        job.principal,
        { protocol: job.binding.route.protocol, body: { ...job.input } },
        {
          logicalRequestId: job.id,
          attemptId: job.id,
          attempt: 1,
          ingressProtocol: 'video.generations',
          routingStrategy: JSON.parse(job.graphSnapshot)?.routing?.strategy ?? 'priority'
        }
      )
  });
}
