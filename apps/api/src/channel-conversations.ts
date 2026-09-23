import {
  ChannelError,
  type ConversationAdmission,
  type ConversationStarter,
  type StartConversationRequest
} from '@keeco/channels';
import type { CollaborationService, CollabScope } from '@keeco/collaboration';

/**
 * P19 batch 43 — the channel conversation starter bridge (P12): a faithful
 * port of the legacy messaging orchestration adapter
 * (`internal/modules/messaging/integration/orchestration/conversations.go`)
 * over the migrated CollaborationService. The legacy adapter is a thin
 * mapping: StartConversation → CollaborationRuntime.Start with the channel
 * session id as the collaboration id, the event trigger kind and the
 * interactive execution mode, returning {sessionId, conversationId: runId,
 * created}. The heavy runtime (command replay, find-or-create workspace,
 * run submission) lives in the collaboration service; this bridge supplies
 * the channel-flavored validation and mapping only.
 *
 * Fidelity notes:
 * - Legacy runtime validation relevant here: actor ids trimmed non-empty,
 *   commandId ≤ 256, requestKey defaults to commandId and ≤ 256, the
 *   collaboration id ≤ 64, triggerId ≤ 256 and the message trimmed
 *   non-empty ≤ 65536 runes (collaboration.go:15). Violations fail as
 *   ChannelError('channel_invalid') — the webhook maps them bounded, never
 *   fakes an admission.
 * - Legacy workspace title: whitespace/control-normalized first message
 *   words joined, a default title when empty, truncated to the max title
 *   runes with an ellipsis (collaboration_title.go). Ported verbatim.
 * - `created` follows the legacy admission contract: true only when the RUN
 *   was created — an exact command replay (same requestKey, same digest)
 *   returns the existing run with created=false (recovery redelivery feeds
 *   the InboundService launch-every-admission path, not a second run). A
 *   digest conflict on the same requestKey fails closed.
 * - Scope: the migrated CollaborationService is bound to one
 *   tenant/workspace scope (local-trusted profile). An actor from a
 *   different tenant is refused, not laundered through another tenant's
 *   workspace — multi-tenant channel admission needs a per-tenant service
 *   factory and stays a documented boundary until then.
 */

const COMMAND_ID_MAX = 256;
const REQUEST_KEY_MAX = 256;
const COLLABORATION_ID_MAX = 64;
const TRIGGER_ID_MAX = 256;
const MESSAGE_MAX_RUNES = 65536;
const TITLE_MAX_RUNES = 60;
const DEFAULT_TITLE = 'New collaboration';

export interface ChannelConversationStarterOptions {
  collaboration: CollaborationService;
  scope: CollabScope;
}

/** Legacy collaborationTitleFromMessage (collaboration_title.go). */
export function collaborationTitleFromMessage(message: string): string {
  const title = message
    .split(/[\s\p{Cc}\p{Cf}]/u)
    .filter((field) => field !== '')
    .join(' ')
    .trim();
  if (title === '') return DEFAULT_TITLE;
  const runes = [...title];
  if (runes.length > TITLE_MAX_RUNES) return `${runes.slice(0, TITLE_MAX_RUNES - 1).join('')}…`;
  return title;
}

export class ChannelConversationStarter implements ConversationStarter {
  constructor(private readonly options: ChannelConversationStarterOptions) {
    if (!options.collaboration) {
      throw new ChannelError('channel_unavailable', 'messaging: channel is unavailable');
    }
  }

  async startConversation(request: StartConversationRequest): Promise<ConversationAdmission> {
    const actor = {
      tenantId: request.actor.tenantId.trim(),
      userId: request.actor.userId.trim()
    };
    const commandId = request.commandId.trim();
    const requestKey = request.requestKey.trim() === '' ? commandId : request.requestKey.trim();
    const sessionId = request.sessionId.trim();
    const triggerId = request.triggerId.trim();
    const message = request.message.trim();
    if (
      actor.tenantId === '' ||
      actor.userId === '' ||
      commandId === '' ||
      commandId.length > COMMAND_ID_MAX ||
      requestKey.length > REQUEST_KEY_MAX ||
      sessionId === '' ||
      sessionId.length > COLLABORATION_ID_MAX ||
      triggerId.length > TRIGGER_ID_MAX ||
      message === '' ||
      [...message].length > MESSAGE_MAX_RUNES
    ) {
      throw new ChannelError('channel_invalid', 'messaging: conversation request is invalid');
    }
    if (actor.tenantId !== this.options.scope.tenantId) {
      // Single-scope collaboration service: cross-tenant channel admission
      // needs a per-tenant factory; refuse bounded instead of laundering.
      throw new ChannelError(
        'channel_unavailable',
        'messaging: conversation runtime is unavailable for the actor tenant'
      );
    }
    // Legacy find-or-create workspace by the channel session id; the title
    // is derived from the first message exactly like the runtime default.
    await this.options.collaboration.ensureCollaboration({
      collaborationId: sessionId,
      kind: 'personal',
      purpose: 'general',
      title: collaborationTitleFromMessage(message),
      ownerId: actor.userId
    });
    const submitted = await this.options.collaboration.submitRun({
      collaborationId: sessionId,
      requestKey,
      prompt: message,
      principal: { subjectKind: 'user', subjectId: actor.userId, source: 'channel' }
    });
    if (submitted.outcome === 'conflict') {
      // Same requestKey with a different payload: legacy command conflict.
      throw new ChannelError('channel_invalid', 'messaging: conversation command conflict');
    }
    if (
      submitted.outcome === 'rejected-agents' ||
      submitted.outcome === 'rejected-model' ||
      submitted.outcome === 'rejected-plugin-plan'
    ) {
      throw new ChannelError('channel_unavailable', 'messaging: conversation run was refused');
    }
    return {
      sessionId,
      conversationId: submitted.run.id,
      created: submitted.outcome === 'created'
    };
  }
}
