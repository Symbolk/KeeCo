import type { AgentContextStrategy, AgentReferenceRequest } from '@keeco/agent-context';
import { eligibleWorkingSetResults } from '@keeco/agent-context/working-set';
import { utf8ByteLength } from '@keeco/contracts/utf8';
import {
  historyEvidenceDigest,
  historyContentDigest,
  isolatedHistoricalPairIndex,
  renderHistoricalToolFact,
  type RunStore,
  type SessionToolEvidence
} from '@keeco/agent-runtime';
import { isDeepStrictEqual } from 'node:util';
import { budgetedSessionResultView } from './tool-result-preview.js';
import type { SessionEvidenceReader } from './session-evidence.js';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
type View = (evidence: SessionToolEvidence) => string | null;

/** All cross-Run projections use the original Session reader and revalidate the
 * same receipt on dispatch. Domain owners may supply more informative views. */
export function sessionResultHistoryStrategy(
  runs: Pick<RunStore, 'getRun' | 'getHistorySource'>,
  evidenceReader: SessionEvidenceReader,
  views: { version: string; receipt?: View; fact?: View; budgeted: boolean } = {
    version: 'session-result-history-v1',
    budgeted: true
  }
): AgentContextStrategy {
  const { version, budgeted, receipt: receiptView, fact: factView } = views;
  const current = async (request: AgentReferenceRequest) => {
    const run = await (runs.getHistorySource
      ? runs.getHistorySource(request.runId)
      : runs.getRun(request.runId));
    if (
      !run ||
      run.id !== request.runId ||
      request.scope?.tenantId !== run.tenantId ||
      request.scope.workspaceId !== run.workspaceId ||
      !isDeepStrictEqual(request.principal, run.input.principal) ||
      request.sessionId !== run.input.sessionContext?.sessionId
    )
      throw new Error('office_history_context_mismatch');
    return run;
  };
  return {
    id: version,
    version,
    requiredTools: ['session.evidence.read'],
    async validate(request, adoption) {
      const run = await current(request);
      const originals = await evidenceReader.readMany(run, adoption.entries, request.signal);
      for (const [index, entry] of adoption.entries.entries()) {
        const original = originals[index];
        const content = original
          ? entry.projection === 'historical-fact'
            ? (factView?.(original) ?? null)
            : (receiptView?.(original) ?? null)
          : null;
        if (entry.projection === 'historical-fact' && !factView)
          throw new Error('office_history_adoption_changed');
        const view =
          content !== null && entry.projection === 'historical-fact'
            ? renderHistoricalToolFact(entry.toolCallId, entry.reference, content)
            : content;
        if (
          !original ||
          original.toolCallId !== entry.toolCallId ||
          historyEvidenceDigest(original) !== entry.sourceDigest ||
          ![view, budgeted && !entry.projection ? budgetedSessionResultView(original) : null].some(
            (candidate) =>
              candidate !== null && historyContentDigest(candidate) === entry.projectedDigest
          )
        )
          throw new Error('office_history_adoption_changed');
      }
    },
    async project(request) {
      if (!request.tools?.some((tool) => tool.id === 'session.evidence.read' && tool.inputSchema))
        return [];
      const readSchema = request.tools?.find(
        (tool) => tool.id === 'session.evidence.read'
      )?.inputSchema;
      const properties =
        record(readSchema) && record(readSchema.properties) ? readSchema.properties : null;
      const part = properties && record(properties.part) ? properties.part : null;
      const canReadArguments = part && Array.isArray(part.enum) && part.enum.includes('arguments');
      const candidates: {
        evidence: SessionToolEvidence;
        content: string;
        projection?: 'historical-fact';
      }[] = [];
      const budget = budgeted ? request.toolResultBudget : undefined;
      const eligible = budget
        ? eligibleWorkingSetResults(request.transcript, 2, budget)
        : undefined;
      const old = budget ? eligibleWorkingSetResults(request.transcript) : undefined;
      const canReadReceipt =
        properties &&
        record(properties.reference) &&
        properties.reference.type === 'string' &&
        record(properties.digest) &&
        properties.digest.type === 'string' &&
        part &&
        Array.isArray(part.enum) &&
        part.enum.includes('receipt');
      const indices = new Map(
        request.transcript.flatMap((entry, index) =>
          entry.role === 'tool' && entry.toolCallId ? [[entry.toolCallId, index] as const] : []
        )
      );
      for (const evidence of request.historicalEvidence ?? []) {
        const index = indices.get(evidence.toolCallId);
        if (eligible && (index === undefined || !eligible.has(index))) continue;
        let content = receiptView?.(evidence) ?? null;
        // This reader verifies the original source's domain authority for any
        // tool without a specialized receipt view. Unsupported sources stay inline.
        if (budget && canReadReceipt) {
          const preview = budgetedSessionResultView(evidence);
          if (preview && (!content || utf8ByteLength(preview) < utf8ByteLength(content)))
            content = preview;
        }
        const pairIndex = isolatedHistoricalPairIndex(request.transcript, evidence);
        const fact =
          factView && canReadArguments && pairIndex >= 0 && (!old || old.has(pairIndex))
            ? factView(evidence)
            : null;
        if (fact) {
          const entry = {
            role: 'assistant',
            content: renderHistoricalToolFact(evidence.toolCallId, evidence.reference, fact)
          };
          const pair = request.transcript
            .slice(pairIndex - 1, pairIndex + 1)
            .map((item) => ({ ...item }));
          if (content) pair[1]!.content = content;
          if (utf8ByteLength(JSON.stringify([entry])) < utf8ByteLength(JSON.stringify(pair))) {
            candidates.push({ evidence, content: fact, projection: 'historical-fact' });
            continue;
          }
        }
        if (content) candidates.push({ evidence, content });
      }
      if (!candidates.length) return [];
      const run = await current(request);
      const originals = await evidenceReader.readMany(
        run,
        candidates.map(({ evidence }) => evidence),
        request.signal
      );
      const replacements = [];
      for (const [index, { evidence, content, projection }] of candidates.entries()) {
        const original = originals[index];
        if (!original) continue;
        if (!isDeepStrictEqual(original, evidence))
          throw new Error('office_history_evidence_mismatch');
        replacements.push({
          toolCallId: evidence.toolCallId,
          expectedContent: evidence.content,
          ...(projection ? { projection } : {}),
          content
        });
      }
      return replacements;
    }
  };
}
