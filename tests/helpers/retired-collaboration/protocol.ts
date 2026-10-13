import {
  collaborationProtocolCapabilities,
  collaborationProtocolId,
  collaborationProtocolVersion,
  collaborationProtocolRequestSchema,
  type CollaborationProtocolErrorCode,
  type CollaborationProtocolResponse
} from '@keeco/contracts';
import {
  CollaborationWorkError,
  type CollaborationWorkActor,
  type CollaborationWorkService
} from './work.js';

/** Stateless wire boundary. Actor must be supplied by the authenticated host, never the envelope. */
export class CollaborationWorkProtocol {
  constructor(
    private readonly work: CollaborationWorkService,
    private readonly onUnexpectedError: (cause: unknown) => void = () => {}
  ) {}

  async handle(
    actor: CollaborationWorkActor | null,
    input: unknown
  ): Promise<CollaborationProtocolResponse> {
    let requestId: string | null = null;
    let version: typeof collaborationProtocolVersion | null = null;
    const error = (code: CollaborationProtocolErrorCode): CollaborationProtocolResponse => ({
      protocol: collaborationProtocolId,
      requestId,
      version,
      ok: false,
      error: { code }
    });
    // Authentication precedes parsing/negotiation; unauthenticated input is not reflected.
    if (!actor) return error('authentication_required');
    const parsed = collaborationProtocolRequestSchema.safeParse(input);
    if (!parsed.success) return error('protocol_invalid');
    const request = parsed.data;
    requestId = request.requestId;
    if (!request.offer.versions.includes(collaborationProtocolVersion))
      return error('protocol_version_unsupported');
    version = collaborationProtocolVersion;
    if (
      request.offer.requiredCapabilities.some(
        (capability) =>
          !collaborationProtocolCapabilities.some((supported) => supported === capability)
      )
    )
      return error('protocol_capability_unsupported');
    try {
      let result: Extract<CollaborationProtocolResponse, { ok: true }>['result'];
      switch (request.method) {
        case 'participation.accept': {
          const participant = await this.work.acceptParticipation(actor, request.collaborationId);
          result = { method: request.method, participantId: participant.id, status: 'active' };
          break;
        }
        case 'work.create':
          result = {
            method: request.method,
            ...(await this.work.create(actor, request.collaborationId, request.params))
          };
          break;
        case 'work.command':
          result = {
            method: request.method,
            ...(await this.work.command(
              actor,
              request.collaborationId,
              request.params.workId,
              request.params.command
            ))
          };
          break;
        case 'work.list': {
          const items = await this.work.list(
            actor,
            request.collaborationId,
            request.params.afterId,
            request.params.limit
          );
          result = {
            method: request.method,
            items,
            nextCursor: items.length === request.params.limit ? items.at(-1)!.id : null
          };
          break;
        }
      }
      return { protocol: collaborationProtocolId, requestId, version, ok: true, result };
    } catch (cause) {
      if (cause instanceof CollaborationWorkError) return error(cause.code);
      this.onUnexpectedError(cause);
      return error('work_unavailable');
    }
  }
}
