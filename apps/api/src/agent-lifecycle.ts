import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AgentPlatformError,
  type AdmissionDecisionRecord,
  type AgentCandidateRecord,
  type AgentInstallationRecord,
  type AgentLifecycleService,
  type AgentReleaseRecord,
  type AgentReleaseRevocationRecord,
  type ReleaseChannel
} from '@keeco/agent-platform';
import type { AgentPlatformActor } from './agent-platform.js';

/**
 * Admission / release REST surface (P12b batch 2). Paths follow the legacy
 * frontend contract (`/api/v1/agents/candidates/*`, `releases`,
 * `releases/revocations`); installations use the legacy
 * `/api/v1/agent-installations` family. Two documented deviations:
 * - candidate minting is `POST /api/v1/agents/candidates?agentId=` (legacy
 *   mints candidates through the construction build plane, which is P12c);
 * - admission decisions carry operator-supplied evidence/waiver digests and
 *   attestation material in the body (legacy computes evidence by running
 *   validation suites; suite execution is P21/P12c, so the platform records
 *   attested evidence instead of fabricating it).
 */

export interface AgentLifecycleRouteOptions {
  lifecycle: AgentLifecycleService;
  resolveActor: (request: FastifyRequest) => AgentPlatformActor | Promise<AgentPlatformActor>;
}

const ERROR_STATUS: Record<string, number> = {
  agent_not_found: 404,
  agent_draft_not_found: 404,
  agent_candidate_not_found: 404,
  agent_decision_not_found: 404,
  agent_revision_not_found: 404,
  agent_release_not_found: 404,
  agent_installation_not_found: 404,
  agent_invalid: 400,
  agent_version_conflict: 409,
  agent_spec_not_valid: 422,
  agent_approval_required: 422,
  agent_approval_revoked: 422,
  agent_release_revoked: 422
};

function fail(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  code: string,
  message: string
): FastifyReply {
  return reply.code(status).send({ error: { code, message, requestId: request.id } });
}

function sendError(error: unknown, request: FastifyRequest, reply: FastifyReply): boolean {
  if (!(error instanceof AgentPlatformError)) return false;
  fail(reply, request, ERROR_STATUS[error.code] ?? 500, error.code, error.message);
  return true;
}

function queryOf(request: FastifyRequest, field: string): string {
  const query = request.query as Record<string, string | undefined>;
  const value = query[field]?.trim();
  if (!value) throw new AgentPlatformError('agent_invalid', `${field} query is required`);
  return value;
}

function toCandidateView(candidate: AgentCandidateRecord) {
  return {
    id: candidate.id,
    agentId: candidate.agentId,
    behaviorDigest: candidate.behaviorDigest,
    candidateDigest: candidate.candidateDigest,
    compilerVersion: candidate.compilerVersion,
    requiredSuites: candidate.requiredSuites,
    createdBy: candidate.createdBy,
    createdAt: candidate.createdAt.toISOString()
  };
}

function toDecisionView(decision: AdmissionDecisionRecord) {
  return {
    id: decision.id,
    agentId: decision.agentId,
    candidateId: decision.candidateId,
    candidateDigest: decision.candidateDigest,
    evidenceSetDigest: decision.evidenceSetDigest,
    waiverSetDigest: decision.waiverSetDigest,
    policyRevision: decision.policyRevision,
    outcome: decision.outcome,
    reasonCodes: decision.reasonCodes,
    decisionDigest: decision.decisionDigest,
    attestationKeyId: decision.attestationKeyId,
    supersedesDecisionId: decision.supersedesDecisionId,
    createdBy: decision.createdBy,
    createdAt: decision.createdAt.toISOString()
  };
}

function toReleaseView(release: AgentReleaseRecord) {
  return {
    id: release.id,
    agentId: release.agentId,
    revisionId: release.revisionId,
    revisionDigest: release.revisionDigest,
    channel: release.channel,
    releaseNotes: release.releaseNotes,
    rolloutConstraints: release.rolloutConstraints,
    releaseDigest: release.releaseDigest,
    createdBy: release.createdBy,
    createdAt: release.createdAt.toISOString()
  };
}

function toRevocationView(revocation: AgentReleaseRevocationRecord) {
  return {
    id: revocation.id,
    agentId: revocation.agentId,
    releaseId: revocation.releaseId,
    reasonCode: revocation.reasonCode
  };
}

function toInstallationView(installation: AgentInstallationRecord) {
  return {
    id: installation.id,
    agentId: installation.agentId,
    releaseId: installation.releaseId,
    status: installation.status,
    version: installation.version,
    installedBy: installation.installedBy,
    createdAt: installation.createdAt.toISOString(),
    updatedAt: installation.updatedAt.toISOString(),
    uninstalledAt: installation.uninstalledAt?.toISOString() ?? null
  };
}

export function registerAgentLifecycleRoutes(
  app: FastifyInstance,
  options: AgentLifecycleRouteOptions
): void {
  const { lifecycle, resolveActor } = options;

  app.post('/api/v1/agents/candidates', async (request, reply) => {
    const who = await resolveActor(request);
    const body = (request.body ?? {}) as { requiredSuites?: string[] };
    try {
      const { candidate, replayed } = await lifecycle.createCandidate({
        tenantId: who.tenantId,
        agentId: queryOf(request, 'agentId'),
        requiredSuites: body.requiredSuites ?? [],
        actor: who.userId
      });
      return reply.code(replayed ? 200 : 201).send(toCandidateView(candidate));
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.get('/api/v1/agents/candidates', async (request, reply) => {
    const who = await resolveActor(request);
    try {
      const candidates = await lifecycle.listCandidates(who.tenantId, queryOf(request, 'agentId'));
      return candidates.map(toCandidateView);
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.get('/api/v1/agents/candidates/admission', async (request, reply) => {
    const who = await resolveActor(request);
    try {
      const candidateId = queryOf(request, 'candidateId');
      const candidate = await lifecycle.getCandidate(who.tenantId, candidateId);
      const status = await lifecycle.admissionStatus(who.tenantId, candidateId);
      return { candidateId: candidate.id, agentId: candidate.agentId, status };
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.post('/api/v1/agents/candidates/admission-decisions', async (request, reply) => {
    const who = await resolveActor(request);
    const body = (request.body ?? {}) as {
      outcome?: 'approved' | 'denied' | 'revoked';
      evidenceSetDigest?: string;
      waiverSetDigest?: string;
      policyRevision?: string;
      reasonCodes?: string[];
      attestationKeyId?: string;
      attestation?: string;
      supersedesDecisionId?: string;
    };
    try {
      const { decision, revision } = await lifecycle.recordDecision({
        tenantId: who.tenantId,
        candidateId: queryOf(request, 'candidateId'),
        outcome: body.outcome ?? 'denied',
        evidenceSetDigest: body.evidenceSetDigest ?? '',
        waiverSetDigest: body.waiverSetDigest ?? '',
        policyRevision: body.policyRevision ?? '',
        ...(body.reasonCodes !== undefined ? { reasonCodes: body.reasonCodes } : {}),
        attestationKeyId: body.attestationKeyId ?? '',
        attestation: body.attestation ?? '',
        ...(body.supersedesDecisionId !== undefined
          ? { supersedesDecisionId: body.supersedesDecisionId }
          : {}),
        actor: who.userId
      });
      return reply.code(201).send({
        decision: toDecisionView(decision),
        ...(revision
          ? {
              revision: {
                id: revision.id,
                revisionDigest: revision.revisionDigest,
                candidateId: revision.candidateId,
                decisionId: revision.decisionId
              }
            }
          : {})
      });
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.get('/api/v1/agents/releases', async (request, reply) => {
    const who = await resolveActor(request);
    try {
      const releases = await lifecycle.listReleases(who.tenantId, queryOf(request, 'agentId'));
      return releases.map(toReleaseView);
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.post('/api/v1/agents/releases', async (request, reply) => {
    const who = await resolveActor(request);
    const body = (request.body ?? {}) as {
      revisionId?: string;
      channel?: ReleaseChannel;
      releaseNotes?: string;
      rolloutConstraints?: string[];
    };
    try {
      const { release, replayed } = await lifecycle.publishRelease({
        tenantId: who.tenantId,
        agentId: queryOf(request, 'agentId'),
        revisionId: body.revisionId ?? '',
        channel: body.channel ?? 'stable',
        ...(body.releaseNotes !== undefined ? { releaseNotes: body.releaseNotes } : {}),
        ...(body.rolloutConstraints !== undefined
          ? { rolloutConstraints: body.rolloutConstraints }
          : {}),
        actor: who.userId
      });
      return reply.code(replayed ? 200 : 201).send(toReleaseView(release));
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.post('/api/v1/agents/releases/revocations', async (request, reply) => {
    const who = await resolveActor(request);
    const body = (request.body ?? {}) as { reasonCode?: string };
    try {
      const { revocation, replayed } = await lifecycle.revokeRelease({
        tenantId: who.tenantId,
        releaseId: queryOf(request, 'releaseId'),
        reasonCode: body.reasonCode ?? '',
        actor: who.userId
      });
      return reply.code(replayed ? 200 : 201).send(toRevocationView(revocation));
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.get('/api/v1/agent-installations', async (request) => {
    const who = await resolveActor(request);
    const installations = await lifecycle.listInstallations(who.tenantId);
    return installations.map(toInstallationView);
  });

  app.post('/api/v1/agent-installations', async (request, reply) => {
    const who = await resolveActor(request);
    const body = (request.body ?? {}) as { agentId?: string; releaseId?: string };
    try {
      if (!body.agentId?.trim() || !body.releaseId?.trim())
        throw new AgentPlatformError('agent_invalid', 'agentId and releaseId are required');
      const installation = await lifecycle.install({
        tenantId: who.tenantId,
        agentId: body.agentId,
        releaseId: body.releaseId,
        actor: who.userId
      });
      return reply.code(201).send(toInstallationView(installation));
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.post('/api/v1/agent-installations/uninstall', async (request, reply) => {
    const who = await resolveActor(request);
    try {
      const installation = await lifecycle.uninstall({
        tenantId: who.tenantId,
        agentId: queryOf(request, 'agentId'),
        actor: who.userId
      });
      return toInstallationView(installation);
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  /** Published-config resolution probe (the same authority P02/P05 consume). */
  app.get('/api/v1/agents/published-config', async (request, reply) => {
    const who = await resolveActor(request);
    const query = request.query as Record<string, string | undefined>;
    try {
      const resolved = await lifecycle.resolvePublishedConfig({
        tenantId: who.tenantId,
        agentId: queryOf(request, 'agentId'),
        ...(query['channel'] !== undefined ? { channel: query['channel'] as ReleaseChannel } : {})
      });
      return {
        release: toReleaseView(resolved.release),
        revision: {
          id: resolved.revision.id,
          revisionDigest: resolved.revision.revisionDigest,
          behaviorDigest: resolved.revision.behaviorDigest
        },
        canonicalSpec: resolved.canonicalSpec
      };
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });
}
