import type { CollaborationService } from '@keeco/collaboration';
import type {
  CollaborationAdmission,
  CollaborationCanceller,
  CollaborationStarter,
  ExternalExecutionObserver
} from '../ports.js';
import { conversionProductName } from '../identity.js';
import {
  CONSTRUCTION_CANCELLED,
  CONSTRUCTION_WAITING_APPROVAL,
  ConstructionSignal,
  EXTERNAL_CONSTRUCTION_FAILED,
  type ExternalExecutionReceipt
} from '../types.js';
import { ConversionError } from '../types.js';

/**
 * Real collaboration ports over `@keeco/collaboration` (P21e round 2):
 * one purpose-'conversion' collaboration per job, an idempotent outer run
 * submission (requestKey `conversion-run:<jobId>` — the collaboration
 * authority dedupes replays), cancel via the command matrix, and receipt
 * observation mapped onto the conversion construction signals.
 *
 * Notes (documented in P21e.md): `submitRun` has no commandId slot — the
 * legacy `conversion-start:<jobId>` command id is dropped at this boundary
 * (requestKey carries idempotency; the job row keeps both values in its own
 * record semantics). The outer run has no dead-letter status; legacy
 * "dead-lettered" maps to terminal `failed` (and `partial`).
 */

function startFailure(): ConversionError {
  return new ConversionError(
    'unavailable',
    'conversion_start_failed',
    '暂时无法开始生成，需求和来源已保存，尚未生成可用产物。'
  );
}

export function createCollaborationStarter(service: CollaborationService): CollaborationStarter {
  return {
    async start(start): Promise<CollaborationAdmission> {
      let collaboration: Awaited<ReturnType<CollaborationService['createCollaboration']>>;
      try {
        collaboration = await service.createCollaboration({
          kind: 'personal',
          purpose: 'conversion',
          title: `能力转化：${conversionProductName(start.message)}`,
          ownerId: start.userId
        });
      } catch {
        throw new ConversionError(
          'unavailable',
          'conversion_collaboration_unbound',
          '转化协作尚未绑定。'
        );
      }
      let outcome: Awaited<ReturnType<CollaborationService['submitRun']>>;
      try {
        outcome = await service.submitRun({
          collaborationId: collaboration.id,
          requestKey: start.requestKey,
          prompt: start.message,
          principal: { subjectKind: 'user', subjectId: start.userId, source: 'conversion' }
        });
      } catch {
        throw startFailure();
      }
      if (outcome.outcome === 'created' || outcome.outcome === 'duplicate') {
        return { collaborationId: collaboration.id, runId: outcome.run.id };
      }
      // conflict / rejected-agents under a deterministic key is a wiring or
      // policy failure, never a retryable client error.
      throw startFailure();
    }
  };
}

export function createCollaborationCanceller(
  service: CollaborationService
): CollaborationCanceller {
  return {
    async cancel(_tenantId, _userId, runId): Promise<void> {
      let outcome: Awaited<ReturnType<CollaborationService['command']>>;
      try {
        outcome = await service.command(runId, 'cancel');
      } catch (error) {
        throw new ConversionError(
          'unavailable',
          'conversion_execution_failed',
          error instanceof Error && error.message.trim() !== ''
            ? error.message.trim()
            : '取消结果尚未确认。'
        );
      }
      if (outcome.outcome === 'accepted') return;
      // Already settled: the receipt observer converges the job from the run's
      // terminal state, so a rejected cancel on a terminal run is not a failure.
      if (outcome.reason === 'run-terminal') return;
      if (outcome.reason === 'run-missing') {
        throw new ConversionError('not_found', 'conversion_execution_failed', '建设执行不存在。');
      }
      throw new ConversionError(
        'unavailable',
        'conversion_execution_failed',
        outcome.reason ?? '取消结果尚未确认。'
      );
    }
  };
}

export function createCollaborationReceiptObserver(
  service: CollaborationService
): ExternalExecutionObserver {
  return {
    async observe(_tenantId, _userId, job): Promise<ExternalExecutionReceipt> {
      const empty: ExternalExecutionReceipt = { taskId: '', queueId: '', runId: '', traceId: '' };
      if (job.runId.trim() === '') return empty;
      let run: Awaited<ReturnType<CollaborationService['getOuterRun']>>;
      try {
        run = await service.getOuterRun(job.runId);
      } catch {
        // Legacy parity: a flapping run read is an empty receipt, not a signal.
        return empty;
      }
      if (run === null) return empty;
      if (run.status === 'cancelled') throw new ConstructionSignal(CONSTRUCTION_CANCELLED);
      if (run.status === 'failed' || run.status === 'partial') {
        throw new ConstructionSignal(EXTERNAL_CONSTRUCTION_FAILED);
      }
      if (run.status === 'waiting_input' && run.waiting?.kind === 'approval') {
        throw new ConstructionSignal(CONSTRUCTION_WAITING_APPROVAL);
      }
      // Durable external identity, merged once by the service: the outer run
      // id plus the inner execution-authority run id once submitted.
      return { taskId: run.innerRunId ?? '', queueId: '', runId: run.id, traceId: '' };
    }
  };
}
