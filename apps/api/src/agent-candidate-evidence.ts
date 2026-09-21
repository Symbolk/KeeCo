import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AgentPlatformError,
  type CandidateEvidenceService,
  type ValidationEvidenceRecord
} from '@keeco/agent-platform';
import type { AgentPlatformActor } from './agent-platform.js';

/**
 * Candidate validation evidence REST surface (P12c batch 6 b-4d). The legacy
 * frontend contract is read-only here: `listEvidence` issues
 * `GET /api/v1/agents/candidates/evidence?agentId=&candidateId=` and expects a
 * bare `ValidationEvidence[]` (legacy handler ListEvidence, workspace.access
 * folds into the session guard). Recording stays service-internal
 * (RecordEvidence with an explicit producer identity) until the
 * StartValidation batch lands.
 */

export interface AgentCandidateEvidenceRouteOptions {
  evidence: CandidateEvidenceService;
  resolveActor: (request: FastifyRequest) => AgentPlatformActor | Promise<AgentPlatformActor>;
}

const ERROR_STATUS: Record<string, number> = {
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
function toEvidenceView(evidence: ValidationEvidenceRecord) {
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
}
