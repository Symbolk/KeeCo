import type { MatterEvent, MatterHistoryReader } from '@keeco/legacy-history';
import type { ConversionExperienceResolver } from '../ports.js';
import { isValidExperience, sealExperience } from '../experience.js';
import { ConversionError, type ExperienceSnapshot } from '../types.js';

/**
 * Real `experience` port over the Matter domain (P21e round 2): assembles the
 * legacy EvidenceSnapshot from live matter reads — the matter row (title,
 * description, rowVersion, factRevision), its memory snapshot (text +
 * revision), and the latest `matter.completed` event as the acceptance
 * record — then seals it with this package's Go-compatible sealer, so the
 * digest is the same contract the jsonb CHECK and the job row pin.
 *
 * Honest gaps (documented in P21e.md): goal bindings do not exist in
 * `@keeco/legacy-history` yet (legacy batch 6/7c deferred), so `goals` seals as
 * []; a matter without a `matter.completed` acceptance event rejects with
 * conversion_experience_not_accepted instead of fabricating one.
 */

const MATTER_COMPLETED_EVENT = 'matter.completed';
const MATTER_EVENTS_PAGE = 200;

function matterErrorCode(error: unknown): string {
  return typeof error === 'object' && error !== null
    ? String((error as { code?: unknown }).code ?? '')
    : '';
}

function mapMatterFailure(error: unknown): never {
  const code = matterErrorCode(error);
  if (code === 'resource_not_found') {
    // Not-found (or not accessible — getAccessible hides both) so list/get
    // visibility rules can hide the job like the legacy module did.
    throw new ConversionError('not_found', 'conversion_experience_invalid', '事项不存在或不可见。');
  }
  if (code === 'matter_invalid') {
    throw new ConversionError('invalid', 'conversion_experience_invalid', '请选择来源事项。');
  }
  throw new ConversionError(
    'unavailable',
    'conversion_experience_unavailable',
    '事项经验暂不可读取。'
  );
}

interface MatterCompletedPayload {
  summary?: unknown;
  evidenceRefs?: unknown;
  decision?: unknown;
}

function latestAcceptance(events: MatterEvent[]): {
  event: MatterEvent;
  payload: MatterCompletedPayload;
} | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]!;
    if (event.type !== MATTER_COMPLETED_EVENT) continue;
    try {
      const payload = JSON.parse(event.payload) as MatterCompletedPayload;
      return { event, payload };
    } catch {
      return null;
    }
  }
  return null;
}

export function createMatterExperienceResolver(
  matter: Pick<MatterHistoryReader, 'get' | 'memory' | 'events'>
): ConversionExperienceResolver {
  return {
    async resolve(tenantId, userId, matterId): Promise<ExperienceSnapshot> {
      const actor = { tenantId, userId };
      let row: Awaited<ReturnType<MatterHistoryReader['get']>>;
      let memoryView: Awaited<ReturnType<MatterHistoryReader['memory']>>;
      let events: MatterEvent[];
      try {
        row = await matter.get(actor, matterId);
        memoryView = await matter.memory(actor, matterId);
        events = await matter.events(actor, matterId, 0, MATTER_EVENTS_PAGE);
      } catch (error) {
        mapMatterFailure(error);
      }
      const acceptance = latestAcceptance(events!);
      if (acceptance === null) {
        throw new ConversionError(
          'invalid',
          'conversion_experience_not_accepted',
          '事项尚未验收，请先完成验收再生成技能草稿。'
        );
      }
      const summary =
        typeof acceptance.payload.summary === 'string' ? acceptance.payload.summary : '';
      const evidenceRefs = Array.isArray(acceptance.payload.evidenceRefs)
        ? acceptance.payload.evidenceRefs.map(String)
        : [];
      let snapshot: ExperienceSnapshot;
      try {
        snapshot = sealExperience({
          version: 1,
          id: '',
          digest: '',
          tenantId,
          ownerUserId: userId,
          matterId: row!.id,
          rowVersion: row!.rowVersion,
          factRevision: row!.factRevision,
          title: row!.title,
          description: row!.description,
          memory: memoryView!.memory.text,
          memoryRevision: memoryView!.memory.revision,
          goals: [],
          acceptance: {
            eventId: acceptance.event.id,
            sequence: acceptance.event.sequence,
            actorId: acceptance.event.actor.id,
            occurredAt: acceptance.event.createdAt,
            summary,
            evidenceRefs
          }
        });
      } catch {
        throw new ConversionError(
          'unavailable',
          'conversion_experience_invalid',
          '事项经验证据不完整。'
        );
      }
      if (!isValidExperience(snapshot)) {
        throw new ConversionError(
          'unavailable',
          'conversion_experience_invalid',
          '事项经验证据不完整。'
        );
      }
      return snapshot;
    }
  };
}
