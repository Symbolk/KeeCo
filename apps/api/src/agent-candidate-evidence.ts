import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AgentPlatformError,
  type CandidateEvidenceService,
  type ValidationEvidenceRecord
} from '@keeco/agent-platform';
import type { AgentPlatformActor } from './agent-platform.js';

/**
 * Candidate validation evidence REST surface (P12c batch 6 b-4d). The legacy
 * frontend contract: `listEvidence` issues
 * `GET /api/v1/agents/candidates/evidence?agentId=&candidateId=` and expects a
 * bare `ValidationEvidence[]` (legacy handler ListEvidence, workspace.access
 * folds into the session guard). Recording landed in P19 batch 26 as operator
 * attestation (`POST …/candidates/validations`), mirroring the workflow-side
 * recordValidation semantics; CI producer evidence stays service-internal
 * (RecordEvidence with an explicit producer identity).
 */

export interface AgentCandidateEvidenceRouteOptions {
  evidence: CandidateEvidenceService;
  resolveActor: (request: FastifyRequest) => AgentPlatformActor | Promise<AgentPlatformActor>;
}

const ERROR_STATUS: Record<string, number> = {
  agent_invalid: 400,
  validation_evidence_invalid: 400,
  validation_suite_not_required: 400,
  agent_candidate_not_found: 404,
  evidence_producer_identity_required: 403,
  evidence_producer_suite_forbidden: 403,
  evidence_binding_conflict: 409
};

function sendError(error: unknown, request: FastifyRequest, reply: FastifyReply): boolean {
  if (!(error instanceof AgentPlatformError)) return false;
  const status = ERROR_STATUS[error.code] ?? 500;
  void reply
    .code(status)
    .send({ error: { code: error.code, message: error.message, requestId: request.id } });
  return true;
}

/** Legacy mapEvidence wire shape. */
export function toEvidenceView(evidence: ValidationEvidenceRecord) {
  return {
    id: evidence.id,
    agentId: evidence.agentId,
    candidateId: evidence.candidateId,
    candidateDigest: evidence.candidateDigest,
    suite: evidence.suite,
    executor: evidence.executor,
    environmentFingerprint: evidence.environmentFingerprint,
    policyRevision: evidence.policyRevision,
    result: evidence.result,
    payloadDigest: evidence.payloadDigest,
    evidenceDigest: evidence.evidenceDigest,
    reasonCodes: [...evidence.reasonCodes],
    findings: evidence.findings.map((finding) => ({ ...finding })),
    ...(evidence.expiresAt !== null ? { expiresAt: evidence.expiresAt.toISOString() } : {}),
    createdBy: evidence.createdBy,
    createdAt: evidence.createdAt.toISOString()
  };
}

export function registerAgentCandidateEvidenceRoutes(
  app: FastifyInstance,
  options: AgentCandidateEvidenceRouteOptions
): void {
  const { evidence, resolveActor } = options;

  app.get('/api/v1/agents/candidates/evidence', async (request, reply) => {
    const who = await resolveActor(request);
    const query = request.query as Record<string, string | undefined>;
    try {
      const listed = await evidence.listEvidence(
        { tenantId: who.tenantId, userId: who.userId },
        query['agentId'] ?? '',
        query['candidateId'] ?? ''
      );
      return listed.map(toEvidenceView);
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  /**
   * Legacy RecordValidation (`POST …/candidates/validations?agentId=&candidateId=`,
   * P19 batch 26): without a body suite the platform really executes the
   * structural canonical suite; operator-attested suites are recorded
   * verbatim. Responds with the full evidence list for the candidate.
   */
  app.post('/api/v1/agents/candidates/validations', async (request, reply) => {
    const who = await resolveActor(request);
    const query = request.query as Record<string, string | undefined>;
    const body = (request.body ?? {}) as {
      suite?: string;
      result?: 'passed' | 'failed' | 'inconclusive';
      reasonCodes?: string[];
      findings?: {
        code: string;
        path?: string;
        expected?: string;
        actual?: string;
        message?: string;
      }[];
    };
    try {
      const agentId = query['agentId']?.trim();
      const candidateId = query['candidateId']?.trim();
      if (!agentId) throw new AgentPlatformError('agent_invalid', 'agentId query is required');
      if (!candidateId)
        throw new AgentPlatformError('agent_invalid', 'candidateId query is required');
      const recorded = await evidence.recordOperatorAttestation(
        { tenantId: who.tenantId, userId: who.userId },
        {
          agentId,
          candidateId,
          ...(body.suite !== undefined ? { suite: body.suite } : {}),
          ...(body.result !== undefined ? { result: body.result } : {}),
          ...(body.reasonCodes !== undefined ? { reasonCodes: body.reasonCodes } : {}),
          ...(body.findings !== undefined ? { findings: body.findings } : {})
        }
      );
      return recorded.map(toEvidenceView);
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });
}
