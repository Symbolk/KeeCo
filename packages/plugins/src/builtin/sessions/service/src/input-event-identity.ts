import { answerContinuationOf, type SessionInputRecord } from './admission.js';
import { isCompanionGreetingActor } from './companion-greeting.js';

/** Updates retain the same semantic seat as input.accepted. In particular,
 * an internal question continuation must never become a second human turn. */
export function inputEventIdentity(input: SessionInputRecord) {
  const actor = {
    type: input.actorType,
    id: input.actorId,
    authorityCeiling: input.authorityCeiling
  };
  const answer = answerContinuationOf(actor, input.content);
  return {
    inputId: input.id,
    inputSeq: input.inputSeq,
    kind: input.kind,
    ...(answer
      ? {
          origin: 'question-answer',
          questionId: answer.questionId,
          continuationRunId: answer.runId,
          responseMode: answer.responseMode
        }
      : isCompanionGreetingActor(actor)
        ? { origin: 'companion-greeting' }
        : {})
  };
}
