import { jsonDomainDeepEqual as isDeepStrictEqual } from '@keeco/contracts/json-domain';
import { sha256Hex } from '@keeco/contracts/sha256';
import {
  sessionToolEvidence,
  type RunHistorySource,
  type SessionToolEvidence
} from '@keeco/agent-runtime/portable';
import {
  contentSourceInputSeq,
  derivationSourceAllowed,
  readingPositionOf,
  sessionItemEvidence,
  type SessionItemEvidence,
  type SessionStore,
  type SessionProjectionStore,
  type ContextRunPort
} from '@keeco/plugins/builtin/sessions';

export interface SessionEvidenceOptions {
  store: Pick<SessionStore, 'getSession' | 'listMemberships'> &
    Pick<SessionProjectionStore, 'listItems' | 'readItemEvidence'>;
  messages: Required<Pick<ContextRunPort, 'createContextReader'>>;
  /** Revalidate the ORIGINAL resource policy, including selection/delegation restrictions. */
  authorizeSources(
    run: RunHistorySource,
    evidence: readonly SessionToolEvidence[],
    signal?: AbortSignal,
    ancestry?: readonly string[]
  ): Promise<readonly (boolean | 'unsupported')[]>;
}

/** No cross-call cache: membership, receipt and source authority are re-read. */
export class SessionEvidenceReader {
  constructor(private readonly options: SessionEvidenceOptions) {}

  /** Null denotes an unsupported source policy; denial or drift fails the whole batch. */
  async readMany(
    run: RunHistorySource,
    references: readonly { reference: string; digest: string }[],
    signal?: AbortSignal
  ): Promise<(SessionToolEvidence | null)[]> {
    return this.readBound(
      run,
      references,
      signal,
      [],
      sessionToolEvidence(run.input.sessionContext?.sections ?? [])
    );
  }

  /** Server-side lineage lookup. A locator alone never grants access or bypasses the current history floor. */
  async readDependency(
    run: RunHistorySource,
    locator: { runId: string; callId: string },
    signal?: AbortSignal,
    ancestry: readonly string[] = []
  ): Promise<SessionToolEvidence> {
    const sealed = run.input.sessionContext;
    const principal = run.input.principal;
    if (
      !sealed ||
      principal?.subject.kind !== 'user' ||
      !isDeepStrictEqual(principal, run.binding?.principal) ||
      principal.tenantId !== run.tenantId ||
      principal.workspaceId !== run.workspaceId
    )
      throw new Error('session_evidence_context_required');
    signal?.throwIfAborted();
    const scope = { tenantId: run.tenantId };
    const session = await this.options.store.getSession(scope, sealed.sessionId);
    if (!session || session.workspaceId !== run.workspaceId || session.lifecycle === 'tombstoned')
      throw new Error('session_evidence_access_denied');
    const position = readingPositionOf(
      session,
      await this.options.store.listMemberships(scope, sealed.sessionId),
      'human',
      principal.subject.id
    );
    if (!position || !Number.isSafeInteger(sealed.sourceInputSeq) || sealed.sourceInputSeq < 0)
      throw new Error('session_evidence_access_denied');
    const itemIds = [`call:${locator.callId}`, `native-call:${locator.runId}:${locator.callId}`];
    const items = this.options.store.readItemEvidence
      ? await this.options.store.readItemEvidence(scope, sealed.sessionId, itemIds)
      : (
          await this.options.store.listItems(scope, sealed.sessionId, {
            afterSeq: -1,
            limit: 3,
            itemIds
          })
        ).map((item) => sessionItemEvidence(item));
    const matches = items.filter(
      (item) =>
        itemIds.includes(item.itemId) &&
        item.sessionId === sealed.sessionId &&
        item.kind === 'call' &&
        !item.parentItemId &&
        item.payload.kind !== 'model' &&
        item.payload.runId === locator.runId &&
        item.payload.callId === locator.callId
    );
    if (
      matches.length !== 1 ||
      !derivationSourceAllowed(
        {
          ...position,
          historyFromInputSeq: Math.max(position.historyFromInputSeq, sealed.sourceInputSeq)
        },
        'members',
        matches[0]!.audience,
        contentSourceInputSeq(matches[0]!.payload)
      )
    )
      throw new Error('session_evidence_access_denied');
    signal?.throwIfAborted();
    const trace = await this.options.messages
      .createContextReader(run.tenantId, sealed.sessionId, [locator])
      .getCall(locator.runId, locator.callId);
    const entries = sessionToolEvidence([
      {
        role: 'notice',
        inputId: null,
        text: JSON.stringify({ traceReference: matches[0]!.itemId, trace, truncated: false })
      }
    ]);
    const entry = entries[0];
    if (
      entries.length !== 1 ||
      !entry ||
      entry.runId !== locator.runId ||
      entry.callId !== locator.callId
    )
      throw new Error('session_evidence_changed_or_unavailable');
    const [verified] = await this.readBound(
      run,
      [{ reference: entry.reference, digest: entry.digest }],
      signal,
      ancestry,
      entries
    );
    if (!verified) throw new Error('session_evidence_source_unsupported');
    const after = this.options.store.readItemEvidence
      ? await this.options.store.readItemEvidence(scope, sealed.sessionId, [entry.reference])
      : (
          await this.options.store.listItems(scope, sealed.sessionId, {
            afterSeq: -1,
            limit: 2,
            itemIds: [entry.reference]
          })
        ).map((item) => sessionItemEvidence(item));
    if (after.length !== 1 || !isDeepStrictEqual(after[0], matches[0]))
      throw new Error('session_evidence_changed_or_unavailable');
    signal?.throwIfAborted();
    return verified;
  }

  private async readBound(
    run: RunHistorySource,
    references: readonly { reference: string; digest: string }[],
    signal: AbortSignal | undefined,
    ancestry: readonly string[],
    entries: readonly SessionToolEvidence[]
  ): Promise<(SessionToolEvidence | null)[]> {
    const sealed = run.input.sessionContext;
    const principal = run.input.principal;
    if (
      !sealed ||
      !principal ||
      principal.subject.kind !== 'user' ||
      principal.tenantId !== run.tenantId ||
      principal.workspaceId !== run.workspaceId ||
      run.binding?.principal.subject.kind !== 'user' ||
      run.binding.principal.subject.id !== principal.subject.id ||
      run.binding.principal.tenantId !== run.tenantId ||
      run.binding.principal.workspaceId !== run.workspaceId
    )
      throw new Error('session_evidence_context_required');
    const scope = { tenantId: run.tenantId };
    const position = async () => {
      signal?.throwIfAborted();
      const session = await this.options.store.getSession(scope, sealed.sessionId);
      if (!session || session.workspaceId !== run.workspaceId || session.lifecycle === 'tombstoned')
        throw new Error('session_evidence_access_denied');
      const memberships = await this.options.store.listMemberships(scope, sealed.sessionId);
      const current = readingPositionOf(session, memberships, 'human', principal.subject.id);
      if (!current || !Number.isSafeInteger(sealed.sourceInputSeq) || sealed.sourceInputSeq < 0)
        throw new Error('session_evidence_access_denied');
      return {
        ...current,
        historyFromInputSeq: Math.max(current.historyFromInputSeq, sealed.sourceInputSeq)
      };
    };
    const initialPosition = await position();
    const loadItems = async () => {
      const itemIds = references.map((entry) => entry.reference);
      const validate = (items: SessionItemEvidence[]) => {
        const seen = new Set<string>();
        for (const item of items) {
          if (
            !item.itemId ||
            seen.has(item.itemId) ||
            !itemIds.includes(item.itemId) ||
            item.sessionId !== sealed.sessionId ||
            typeof item.fingerprint !== 'string' ||
            !item.fingerprint
          )
            throw new Error('session_evidence_item_mismatch');
          seen.add(item.itemId);
        }
        return items;
      };
      if (this.options.store.readItemEvidence) {
        signal?.throwIfAborted();
        return validate(
          await this.options.store.readItemEvidence(scope, sealed.sessionId, itemIds)
        );
      }
      const items: SessionItemEvidence[] = [];
      let afterSeq = -1;
      for (;;) {
        signal?.throwIfAborted();
        const page = await this.options.store.listItems(scope, sealed.sessionId, {
          afterSeq,
          limit: 1000,
          itemIds
        });
        items.push(...page.map((item) => sessionItemEvidence(item)));
        if (page.length < 1000) break;
        const next = Number(page[page.length - 1]!.throughCursor);
        if (!Number.isSafeInteger(next) || next <= afterSeq)
          throw new Error('session_evidence_cursor_invalid');
        afterSeq = next;
      }
      return validate(items);
    };
    const items = await loadItems();
    const selected = references.map(({ reference, digest }) => {
      signal?.throwIfAborted();
      const matched = entries.filter(
        (entry) => entry.reference === reference && entry.digest === digest
      );
      if (matched.length !== 1 || matched[0]!.runId === run.id)
        throw new Error('session_evidence_not_in_snapshot');
      const evidence = matched[0]!;
      const item = items.find((entry) => entry.itemId === reference);
      const payload = item?.payload as Record<string, unknown> | undefined;
      if (
        !item ||
        item.kind !== 'call' ||
        item.parentItemId ||
        payload?.kind === 'model' ||
        payload?.runId !== evidence.runId ||
        payload.callId !== evidence.callId ||
        payload.tool !== evidence.tool ||
        !derivationSourceAllowed(
          initialPosition,
          'members',
          item.audience,
          contentSourceInputSeq(payload)
        )
      )
        throw new Error('session_evidence_access_denied');
      return { evidence, item };
    });
    const reader = this.options.messages.createContextReader(
      run.tenantId,
      sealed.sessionId,
      selected.map(({ evidence }) => ({ runId: evidence.runId, callId: evidence.callId }))
    );
    await Promise.all(
      selected.map(async ({ evidence }) => {
        const trace = (await reader.getCall(evidence.runId, evidence.callId)) as {
          runId?: string;
          callId?: string;
          tool?: string;
          outcome?: unknown;
          result?: unknown;
          reason?: unknown;
          invocation?: { id?: string; name?: string; arguments?: string };
        } | null;
        if (
          !trace ||
          trace.runId !== evidence.runId ||
          trace.callId !== evidence.callId ||
          trace.tool !== evidence.tool ||
          trace.invocation?.arguments !== evidence.arguments ||
          trace.invocation.name !== evidence.tool ||
          `history_${sha256Hex(JSON.stringify([trace.runId, trace.callId, trace.invocation.id]))
            .slice(0, 32)}` !== evidence.toolCallId ||
          !isDeepStrictEqual(JSON.parse(evidence.content), {
            outcome: trace.outcome,
            result: trace.result,
            ...(trace.reason ? { reason: trace.reason } : {})
          })
        )
          throw new Error('session_evidence_changed_or_unavailable');
      })
    );
    signal?.throwIfAborted();
    const sources = await this.options.authorizeSources(
      run,
      selected.map(({ evidence }) => evidence),
      signal,
      ancestry
    );
    if (
      sources.length !== selected.length ||
      sources.some((source) => source !== true && source !== 'unsupported')
    )
      throw new Error('session_evidence_source_denied');
    const freshItems = await loadItems();
    const finalPosition = await position();
    const results = selected.map(({ evidence, item }, index) => {
      const freshItem = freshItems.find((entry) => entry.itemId === evidence.reference);
      if (!freshItem || !isDeepStrictEqual(freshItem, item))
        throw new Error('session_evidence_changed_or_unavailable');
      // Do not let a membership withdrawal during a slow source read grant one more read.
      if (
        !derivationSourceAllowed(
          finalPosition,
          'members',
          item.audience,
          contentSourceInputSeq(freshItem.payload)
        )
      )
        throw new Error('session_evidence_access_denied');
      return sources[index] === 'unsupported' ? null : evidence;
    });
    signal?.throwIfAborted();
    return results;
  }

  async read(run: RunHistorySource, reference: string, digest: string, signal?: AbortSignal) {
    const result = (await this.readMany(run, [{ reference, digest }], signal))[0];
    if (!result) throw new Error('session_evidence_source_unsupported');
    return result;
  }
}
