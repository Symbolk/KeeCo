import type { CollaborationRunHistoryItemView, CollaborationRunView } from '@keeco/shared/api';
import { isAskHumanHelpReply } from '@keeco/plugins/builtin/sessions/client';
import { collaborationRunContainsAskHumanHelp } from './CollaborationRunMessages';

export function groupCollaborationHumanHelpTurns<
  T extends Pick<CollaborationRunHistoryItemView, 'message'> & CollaborationRunView
>(turns: T[]): T[][] {
  const groups: T[][] = [];
  for (const turn of turns) {
    const group = groups[groups.length - 1];
    const previous = group?.[group.length - 1];
    if (
      previous &&
      isAskHumanHelpReply(turn.message) &&
      collaborationRunContainsAskHumanHelp(previous)
    ) {
      group.push(turn);
      continue;
    }
    groups.push([turn]);
  }
  return groups;
}

export function shouldAbsorbHumanHelpPrompt(
  prompt: string,
  previous?: CollaborationRunView
): boolean {
  return Boolean(
    previous && isAskHumanHelpReply(prompt) && collaborationRunContainsAskHumanHelp(previous)
  );
}
