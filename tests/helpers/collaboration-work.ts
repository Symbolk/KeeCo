import { newEntityId } from '@keeco/ids';
import {
  CollaborationWorkService,
  type CollaborationStore,
  type ParticipantRole
} from './retired-collaboration/index.js';

export async function workFixture(store: CollaborationStore) {
  const scope = { tenantId: 'work-tenant', workspaceId: 'work-space' };
  const id = newEntityId();
  await store.createCollaboration({
    ...scope,
    collaborationId: id,
    kind: 'group',
    purpose: 'general',
    title: 'Team',
    ownerId: 'owner',
    now: new Date()
  });
  const service = new CollaborationWorkService(store);
  const actor = (userId: string) => ({ ...scope, userId });
  const add = async (userId: string, role: ParticipantRole, accept = true) => {
    const result = await store.addParticipant({
      collaborationId: id,
      participantId: newEntityId(),
      principalType: 'human',
      principalId: userId,
      role,
      participantScope: 'collaboration',
      actorType: 'human',
      actorId: 'owner',
      now: new Date()
    });
    if (result.outcome === 'rejected') throw new Error(result.reason);
    if (accept) await service.acceptParticipation(actor(userId), id);
    return result.participant.id;
  };
  const assigneeId = await add('producer', 'contributor');
  const reviewerId = await add('reviewer', 'reviewer');
  const replacementId = await add('replacement', 'contributor');
  const reviewer2Id = await add('reviewer2', 'reviewer');
  await add('observer', 'observer');
  const createBody = {
    requestKey: 'first-task',
    title: 'Prepare report',
    objective: 'Compare results',
    acceptanceCriteria: 'Sources and conclusions reviewed',
    assigneeId,
    reviewerId,
    dependencyIds: []
  };
  const create = (overrides: Record<string, unknown> = {}) =>
    service.create(actor('owner'), id, { ...createBody, ...overrides });
  return {
    store,
    service,
    scope,
    id,
    actor,
    add,
    create,
    createBody,
    assigneeId,
    reviewerId,
    replacementId,
    reviewer2Id
  };
}
