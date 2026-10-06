import {
  inputExcerptOf,
  type SessionAdmissionStore,
  type SessionStore,
  type SessionTitleResult,
  type SessionTitles
} from '@keeco/session';

/**
 * One short completion as the run's own user, on the run's own model, so
 * authorization, quota and metering are the user's — never a service identity.
 */
export type SessionTitleModelCall = (input: {
  tenantId: string;
  userId: string;
  modelIdentifier: string;
  instruction: string;
  prompt: string;
  signal: AbortSignal;
}) => Promise<string | null>;

/** The settled-run facts a title needs; a subset of the scheduler's run facts. */
export interface TitleTurnFacts {
  readonly runId: string;
  readonly status: string;
  readonly runRole: string;
  readonly output: string | null;
  readonly sourceInputSeq?: number;
  readonly answeringInputSeq?: number;
  readonly principalUserId?: string;
  readonly modelIdentifier?: string;
}

/** Titles are written while a conversation is young; later turns keep the topic. */
export const TITLE_GENERATION_TURNS = 3;

const EXCERPT_RUNES = 1_500;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TRACKED_RUNS = 4_096;

export const SESSION_TITLE_INSTRUCTION = [
  'You name conversations. Reply with one short title for the conversation below and nothing else.',
  "Write it in the language of the user's messages: at most 16 characters for Chinese or Japanese, at most 8 words otherwise.",
  'Name the topic instead of repeating the request. No quotes, no emoji, no trailing punctuation, no "Title:" prefix.'
].join('\n');

const excerpt = (text: string): string => {
  const runes = [...text.trim()];
  return runes.length > EXCERPT_RUNES
    ? `${runes.slice(0, EXCERPT_RUNES).join('')}…`
    : runes.join('');
};

/** First line of the model's reply without labels, wrapping quotes or closing punctuation. */
export function cleanGeneratedTitle(raw: string): string {
  const line = raw
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find((part) => part !== '');
  if (!line) return '';
  return line
    .replace(/^(?:#+\s*|\*+)/, '')
    .replace(/^(?:title|标题|題名|タイトル)\s*[:：]\s*/i, '')
    .replace(/^["'“”‘’《「『`*\s]+/u, '')
    .replace(/["'“”‘’》」』`*。．.!！?？,，;；:：、\s]+$/u, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Replaces a conversation's automatic title (its first message) with a short
 * model-written topic after an early turn settles. It never touches a title a
 * person chose: {@link SessionTitles.rename} re-checks that under the write.
 */
export class SessionTitleGeneration {
  private readonly attempted = new Set<string>();
  private readonly controllers = new Set<AbortController>();
  private readonly jobs = new Set<Promise<void>>();
  private closed = false;

  constructor(
    private readonly options: {
      titles: Pick<SessionTitles, 'rename' | 'isAutomatic'>;
      store: Pick<SessionStore, 'getSession'>;
      admission: Pick<SessionAdmissionStore, 'listInputs'>;
      complete: SessionTitleModelCall;
      timeoutMs?: number;
      onError?: (sessionId: string, error: unknown) => void;
    }
  ) {}

  /** Starts at most one background attempt per settled run; never blocks the caller. */
  afterTurn(scope: { tenantId: string }, sessionId: string, run: TitleTurnFacts): void {
    if (this.closed || !this.eligible(run) || this.attempted.has(run.runId)) return;
    if (this.attempted.size >= MAX_TRACKED_RUNS) this.attempted.clear();
    this.attempted.add(run.runId);
    const job: Promise<void> = this.generate(scope, sessionId, run)
      .then(
        () => undefined,
        (error: unknown) => this.options.onError?.(sessionId, error)
      )
      .finally(() => this.jobs.delete(job));
    this.jobs.add(job);
  }

  async generate(
    scope: { tenantId: string },
    sessionId: string,
    run: TitleTurnFacts
  ): Promise<SessionTitleResult | null> {
    if (this.closed || !this.eligible(run)) return null;
    const session = await this.options.store.getSession(scope, sessionId);
    if (!session || session.lifecycle !== 'open') return null;
    if (!(await this.options.titles.isAutomatic(scope, session))) return null;
    const inputs = await this.options.admission.listInputs(scope, sessionId, {
      afterSeq: 0,
      limit: TITLE_GENERATION_TURNS
    });
    const questions = inputs
      .map((input) => inputExcerptOf(input.content).excerpt?.trim())
      .filter((text): text is string => !!text);
    // close() can run during any of the reads above, before a controller exists.
    if (this.closed || !questions.length) return null;
    const lines = questions.map((text) => `User: ${excerpt(text)}`);
    if (run.output?.trim()) lines.push(`Assistant: ${excerpt(run.output)}`);
    const controller = new AbortController();
    this.controllers.add(controller);
    let raw: string | null;
    try {
      raw = await this.options.complete({
        tenantId: scope.tenantId,
        userId: run.principalUserId!,
        modelIdentifier: run.modelIdentifier!,
        instruction: SESSION_TITLE_INSTRUCTION,
        prompt: `<conversation>\n${lines.join('\n\n')}\n</conversation>`,
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
        ])
      });
    } finally {
      this.controllers.delete(controller);
    }
    const title = cleanGeneratedTitle(raw ?? '');
    if (!title || this.closed) return null;
    return this.options.titles.rename(
      scope,
      { type: 'human', id: run.principalUserId! },
      sessionId,
      { title, source: 'auto', eventId: `generated:${run.runId}` }
    );
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const controller of this.controllers) controller.abort();
    await Promise.allSettled([...this.jobs]);
  }

  private eligible(run: TitleTurnFacts): boolean {
    const turn = run.answeringInputSeq ?? run.sourceInputSeq;
    return (
      (run.status === 'succeeded' || run.status === 'failed') &&
      run.runRole !== 'child' &&
      turn !== undefined &&
      turn <= TITLE_GENERATION_TURNS &&
      !!run.principalUserId &&
      !!run.modelIdentifier
    );
  }
}
