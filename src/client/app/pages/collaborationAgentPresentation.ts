import type { CollaborationRunView } from '@tlaic/shared/api';
import type { CollaborationAgentMessage } from './collaborationMessageTimeline';
import { agentVisibleText } from './agentVisibleText';
import { collaborationResultText, collaborationTaskReplies } from './collaborationTaskDelivery';

/** Facts shared by chat and trajectory; each view still owns its own layout. */
export function collaborationAgentPresentation(
  run: CollaborationRunView,
  message: CollaborationAgentMessage,
  active = false
) {
  const step = run.steps.find((item) => item.id === message.stepId);
  const taskReplies = collaborationTaskReplies(run);
  const published =
    taskReplies.length && message.result
      ? message.content ||
        collaborationResultText(step ? step.output : run.result) ||
        taskReplies.find((item) => (item.stepId || '') === message.stepId)?.content
      : undefined;
  const publishedInStream = message.deltas.some(
    (delta) => delta.kind === 'message' && delta.text.trim() === published?.trim()
  );
  const content = agentVisibleText(
    message.content || (publishedInStream ? published || '' : ''),
    active
  );
  const prose = agentVisibleText(
    message.deltas
      .filter((delta) => delta.kind === 'message')
      .map((delta) => delta.text)
      .join(''),
    active
  );
  const normalizedPrefix = (value: string) => value.trim().replace(/[,;，；]/gu, '，');
  const settledExtendsProse = Boolean(
    published &&
    content.trim() &&
    prose.trim() &&
    normalizedPrefix(content).startsWith(normalizedPrefix(prose))
  );
  const revisedPublishedProse = Boolean(
    published &&
    prose.trim() &&
    content.trim() &&
    prose.trim() !== content.trim() &&
    !settledExtendsProse
  );
  const showProcessMessage = Boolean(
    prose.trim() &&
    prose.trim() !== content.trim() &&
    !settledExtendsProse &&
    !revisedPublishedProse
  );
  return {
    content,
    prose,
    published,
    revisedPublishedProse,
    showProcessMessage,
    settledExtendsProse
  };
}
