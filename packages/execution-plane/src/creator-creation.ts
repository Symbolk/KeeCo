import type { ExecutionPrincipal } from '@keeco/agent-runtime';
import {
  CreatorError,
  creatorDigest,
  validateCreatorCreationJob,
  type CreatorCreationContext,
  type CreatorStore,
  type CreatorDraftInput,
  type CreatorActor
} from '@keeco/creator-runtime';
import type { AgentCreationJobContext } from '@keeco/agent-platform';
import type { Principal } from '@keeco/contracts';

/** Called only by the existing Session command acceptance after its durable input admission.
 * The sealed principal and input reference come from that host path, never from tool arguments. */
export function creatorInputCreationContext(
  accepted: ExecutionPrincipal,
  input: { inputId: string; inputSeq: number },
  proofActive: (principal: ExecutionPrincipal) => Promise<boolean>
): CreatorCreationContext {
  const principal = structuredClone(accepted);
  const source = {
    kind: 'session-input' as const,
    inputId: input.inputId,
    inputSeq: input.inputSeq
  };
  if (principal.subject.kind !== 'user' || principal.machine || principal.delegatedBy)
    throw new CreatorError('creator_creation_identity_invalid');
  const local = principal.localOwnerAuthentication;
  const account = principal.accountAuthentication;
  if (
    !!local === !!account ||
    (local && local.kind !== 'local-owner') ||
    (account && !['account-session', 'device-resource'].includes(account.kind))
  )
    throw new CreatorError('creator_creation_identity_invalid');
  const subject: CreatorCreationContext['subject'] = {
    scope: { tenantId: principal.tenantId, userId: principal.subject.id },
    creator: local
      ? { kind: 'local-owner', id: local.ownerId }
      : { kind: 'account', id: account!.accountId },
    deviceId: local?.deviceId ?? (account?.kind === 'device-resource' ? account.deviceId : null)
  };
  return Object.freeze({
    subject: Object.freeze({
      ...subject,
      scope: Object.freeze(subject.scope),
      creator: Object.freeze(subject.creator)
    }),
    source: Object.freeze(source),
    async assertCurrent() {
      if (!(await proofActive(structuredClone(principal))))
        throw new CreatorError('creator_creation_identity_invalid');
    }
  });
}

/** Reuses the original job store and current authorizer; the historical root grants no rights. */
export function createCreatorAgentOriginReader(
  store: CreatorStore,
  authorize: (actor: CreatorActor) => Promise<void>,
  currentPrincipal?: (input: CreatorDraftInput) => Promise<Principal | null>
): (input: CreatorDraftInput, mode: 'create' | 'recover') => Promise<AgentCreationJobContext> {
  return async (input, mode) => {
    const intent = structuredClone(input);
    if (!intent.creation) throw new CreatorError('creator_creation_evidence_invalid');
    const creation = intent.creation;
    const assertCurrent = async () => {
      await authorize(intent.actor);
      const job = await store.get(intent.actor, creation.jobId);
      if (!job) throw new CreatorError('creator_creation_evidence_invalid');
      validateCreatorCreationJob(job, intent.actor, creation.jobId);
      const step = job.activeStep;
      if (
        !job.creation ||
        creatorDigest(job.creation) !== creatorDigest(creation) ||
        step?.kind !== 'draft' ||
        step.draft?.kind !== 'agent' ||
        step.operationKey !== intent.operationKey ||
        intent.operationKey !== `${job.id}:${job.generation}:draft:${step.artifactKey}` ||
        !step.draft.prepared ||
        !intent.prepared ||
        creatorDigest(step.draft.content) !== creatorDigest(intent.content) ||
        creatorDigest(step.draft.prepared) !== creatorDigest(intent.prepared) ||
        creatorDigest(step.draft.previous ?? null) !== creatorDigest(intent.previous ?? null)
      )
        throw new CreatorError('creator_creation_evidence_invalid');
      const dependencies = step.draft.dependencies.map((key) =>
        job.artifacts.find((artifact) => artifact.key === key)
      );
      if (
        dependencies.some((entry) => !entry) ||
        creatorDigest(dependencies) !== creatorDigest(intent.dependencies)
      )
        throw new CreatorError('creator_creation_evidence_invalid');
      if (mode === 'create' && (job.cancellation || job.state !== 'drafting'))
        throw new CreatorError('creator_cancelled');
    };
    await assertCurrent();
    return {
      purpose: mode,
      subject: {
        scope: structuredClone(creation.scope),
        creator: structuredClone(creation.creator),
        deviceId: creation.deviceId
      },
      source: {
        jobId: creation.jobId,
        creationId: creation.id,
        creationDigest: creation.contentDigest,
        sessionId: creation.sessionId,
        operationKeyDigest: creatorDigest(intent.operationKey)
      },
      ...(currentPrincipal
        ? {
            async readPrincipal() {
              await assertCurrent();
              const principal = await currentPrincipal(structuredClone(intent));
              if (!principal) throw new CreatorError('creator_current_principal_unavailable');
              const captured = structuredClone(principal);
              await assertCurrent();
              return captured;
            }
          }
        : {}),
      assertCurrent
    };
  };
}
