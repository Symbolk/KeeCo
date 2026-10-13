import { basename } from 'node:path';
import type { EvaluationEvidenceLink, EvaluationEvidenceView } from '@keeco/contracts';
import {
  EvaluationError,
  evaluationDigest,
  type EvaluationEvidence,
  type EvaluationPlan
} from './types.js';

export function evidenceLink(
  evidence: EvaluationEvidence,
  label: string,
  base: string
): EvaluationEvidenceLink {
  return {
    id: evidence.id,
    label,
    score: evidence.score,
    passed: evidence.passed,
    purpose: evidence.purpose,
    planDigest: evidence.planDigest,
    passedCount: evidence.trials.filter((trial) => trial.passed).length,
    totalCount: evidence.trials.length,
    url: `${base}/evidence/${encodeURIComponent(evidence.id)}`
  };
}

/** Human-only receipt. Never exposes host paths, credentials, prompts or raw logs. */
export function evidenceView(
  plan: EvaluationPlan,
  evidence: EvaluationEvidence
): EvaluationEvidenceView {
  const { digest, ...body } = evidence;
  if (
    evaluationDigest(body) !== digest ||
    evidence.planDigest !== plan.digest ||
    evidence.planId !== plan.id
  )
    throw new EvaluationError('evaluation_evidence_mismatch');
  return {
    id: evidence.id,
    name: plan.name,
    purpose: evidence.purpose,
    score: evidence.score,
    passed: evidence.passed,
    digest,
    planDigest: evidence.planDigest,
    candidateDigest: evidence.candidateDigest,
    environmentDigest: evidence.environmentDigest,
    plugin: plan.pin.plugin,
    version: plan.pin.version,
    codeDigest: plan.pin.digest,
    runnerDigest: plan.runnerDigest,
    integrity: 'verified',
    limitations: plan.limitations,
    trials: evidence.trials.map((t) => ({
      id: t.id,
      taskKey: t.taskKey,
      repeat: t.repeat,
      reward: t.reward,
      passed: t.passed,
      latencyMs: t.latencyMs,
      totalTokens: t.totalTokens,
      modelFingerprint: t.modelFingerprint,
      runtime: t.runtime,
      environment: Object.fromEntries(
        ['imageId', 'sourceCommit', 'benchflowCommit', 'platform', 'arch'].flatMap((key) =>
          typeof t.environment[key] === 'string'
            ? [[key, (t.environment[key] as string).slice(0, 512)]]
            : []
        )
      ),
      checks: t.diagnostics ?? [],
      artifacts: t.artifacts.map((f) => ({
        name: basename(f.path),
        bytes: f.bytes,
        digest: f.digest
      }))
    }))
  };
}
