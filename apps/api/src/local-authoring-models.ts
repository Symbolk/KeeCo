import { isDeepStrictEqual } from 'node:util';
import {
  currentModelInvocationOrigin,
  createContextPackManifest,
  type ModelGenerateRequest
} from '@keeco/agent-runtime';
import { CreatorError, creatorDigest, type CreatorActor } from '@keeco/creator-runtime';
import type {
  CreatorAdditionalTestModels,
  GovernedAdHocModelCall,
  PersonalLocalModelTargetOptions
} from '@keeco/execution-plane';
import { LocalConnectedModels, isConnectedModel } from './local-connected-models.js';

/** Reuse the conversation connection, authority, dispatch and goal ledger for Skill tests. */
export function connectedAuthoringModels(
  connected: LocalConnectedModels,
  governance: PersonalLocalModelTargetOptions['governance']
) {
  const snapshotOf = (
    actor: CreatorActor,
    snapshot: Awaited<ReturnType<LocalConnectedModels['describe']>>
  ) => {
    return {
      ...snapshot,
      protocol: 'keeco.device-model',
      revisionDigest: creatorDigest([
        'creator-connected-model/v1',
        actor.tenantId,
        actor.userId,
        snapshot
      ])
    };
  };
  const capture = async (actor: CreatorActor, identifier: string) =>
    snapshotOf(actor, await connected.describe(actor, identifier));
  const models: CreatorAdditionalTestModels = {
    supports: isConnectedModel,
    capture,
    async resolve(actor, identifier, revisionDigest) {
      const current = await capture(actor, identifier);
      if (current.revisionDigest !== revisionDigest)
        throw new CreatorError('creator_model_changed');
      return current;
    },
    async defaultIdentifier(actor) {
      return (
        (await connected.list(actor)).find((model) => model.resource.preferred)?.identifier ?? null
      );
    },
    async list(actor) {
      return (await connected.describeAll(actor)).map(({ name, ...snapshot }) => ({
        id: snapshot.identifier,
        name,
        revisionDigest: snapshotOf(actor, snapshot).revisionDigest
      }));
    }
  };
  const wrap =
    (local: GovernedAdHocModelCall): GovernedAdHocModelCall =>
    async (input) => {
      if (!isConnectedModel(input.modelIdentifier)) return local(input);
      const origin = input.modelOrigin ?? currentModelInvocationOrigin();
      if (
        !origin ||
        origin.principal.subjectKind !== 'user' ||
        origin.principal.tenantId !== input.tenantId ||
        origin.principal.subjectId !== input.userId
      )
        throw new CreatorError('creator_model_origin_required');
      if (input.modelCatalogId != null) throw new CreatorError('creator_model_changed');
      const snapshot = await connected.describe(input, input.modelIdentifier);
      if (input.expectedModelFingerprint && input.expectedModelFingerprint !== snapshot.fingerprint)
        throw new CreatorError('creator_model_changed');
      const budget = input.generate.callBudget
        ? structuredClone(input.generate.callBudget)
        : undefined;
      const request = {
        ...input.generate,
        ...(budget ? { callBudget: Object.freeze(budget) } : {}),
        invocation: {
          ...origin,
          modelIdentifier: input.modelIdentifier,
          modelCatalogId: null,
          modelSemanticDigest: snapshot.fingerprint,
          tool: null
        },
        beforeDispatch: async (current, signal) => {
          // The shared Goal governor may add a budget to an unbounded auxiliary
          // request. Explicit test limits and the effective wire budget cannot change.
          const effectiveBudget = budget ?? structuredClone(current.callBudget);
          if (!isDeepStrictEqual(current.callBudget, effectiveBudget))
            throw new CreatorError('creator_model_budget_changed');
          await input.generate.beforeDispatch?.(current, signal);
          if (!isDeepStrictEqual(current.callBudget, effectiveBudget))
            throw new CreatorError('creator_model_budget_changed');
        }
      } as ModelGenerateRequest;
      request.contextPack = createContextPackManifest(request, {
        strategyVersion: 'ad-hoc-full-v1'
      });
      // No provider credentials or enterprise model rows are copied into SQLite.
      const client = connected.client(
        {
          id: 'authoring-connected-only',
          async generate() {
            throw new CreatorError('creator_model_changed');
          }
        },
        governance
      );
      return { ...(await client.generate(request)), modelFingerprint: snapshot.fingerprint };
    };
  return { models, wrap };
}
