import {
  AGENT_ADMISSION_POLICY,
  NATIVE_VALIDATION_SUITES,
  admissionDigest,
  newValidationEvidence,
  newValidationEvidenceId,
  type AgentLifecycleService,
  type AgentPlatformStore
} from '@keeco/agent-platform';

/** Explicit mocked validator output for tests of downstream behavior only.
 * Does NOT run validators or prove publication compatibility. Real acceptance
 * uses AgentAdmissionService/HTTP (agent-server-admission/model-publication).
 * No product bypass: the normal consumer still verifies the persisted batch. */
export async function recordApprovalFixture(
  store: AgentPlatformStore,
  lifecycle: AgentLifecycleService,
  input: Parameters<AgentLifecycleService['recordDecision']>[0]
) {
  if (input.outcome !== 'approved') throw new Error('Fixture requires approved outcome');
  const candidate = await store.getCandidate(input.tenantId, input.candidateId);
  if (!candidate) throw new Error('Fixture candidate missing');
  const batch = admissionDigest({ fixture: input.evidenceSetDigest, candidate: candidate.id });
  const rows = [];
  for (const suite of new Set([
    ...NATIVE_VALIDATION_SUITES,
    ...candidate.requiredSuites,
    ...candidate.canonicalSpec.evaluationPolicy.requiredSuites
  ])) {
    const row = newValidationEvidence({
      id: newValidationEvidenceId(),
      candidate,
      suite,
      executor: AGENT_ADMISSION_POLICY,
      environmentFingerprint: batch,
      policyRevision: AGENT_ADMISSION_POLICY,
      result: 'passed',
      payloadDigest: admissionDigest({ fixtureOnly: true, suite }),
      findings: [],
      expiresAt: new Date(candidate.createdAt.getTime() + 5 * 60_000),
      actor: input.actor,
      now: candidate.createdAt
    });
    rows.push((await store.createOrGetEvidence(row)).evidence);
  }
  return lifecycle.recordDecision({
    ...input,
    evidenceSetDigest: admissionDigest(rows.map((row) => row.evidenceDigest).sort()),
    waiverSetDigest: admissionDigest([]),
    policyRevision: AGENT_ADMISSION_POLICY,
    attestationKeyId: 'server-evaluation-record/v1',
    attestation: `server-record:${batch}`,
    reasonCodes: []
  });
}
