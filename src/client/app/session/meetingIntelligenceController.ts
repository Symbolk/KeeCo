import {
  loadMeetingDraft,
  saveMeetingDraft,
  meetingAnalysisPrompt,
  parseMeetingDigest,
  submitMeetingAnalysis,
  readMeetingAnalysis,
  type MeetingLiveDraft
} from './meetingIntelligence';

export interface MeetingIntelligenceSnapshot {
  draft: MeetingLiveDraft;
  busy: boolean;
  error: string;
  storageError: string;
}
export interface MeetingIntelligencePorts {
  submit: typeof submitMeetingAnalysis;
  read: typeof readMeetingAnalysis;
  wait: (signal: AbortSignal) => Promise<void>;
}
const wait = (signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, 1500);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
  });

/** One pending snapshot at a time. New transcript never waits for inference. */
export class MeetingIntelligenceController {
  private state: MeetingIntelligenceSnapshot;
  private running: Promise<void> | null = null;
  private abort = new AbortController();
  constructor(
    private readonly accountId: string | undefined,
    private readonly scope: string,
    private readonly model: () => string | undefined,
    private readonly changed: (snapshot: MeetingIntelligenceSnapshot) => void,
    private readonly ports: MeetingIntelligencePorts = {
      submit: submitMeetingAnalysis,
      read: readMeetingAnalysis,
      wait
    }
  ) {
    this.state = {
      draft: loadMeetingDraft(accountId, scope),
      busy: false,
      error: '',
      storageError: ''
    };
  }
  get snapshot() {
    return this.state;
  }
  private publish(draft = this.state.draft) {
    let storageError = '';
    try {
      saveMeetingDraft(this.accountId, this.scope, draft);
    } catch {
      storageError = '本机存储已满或不可用，请导出会议记录后再关闭。';
    }
    this.state = { ...this.state, draft, storageError };
    if (!this.abort.signal.aborted) this.changed(this.state);
  }
  add(text: string, elapsedMs: number) {
    const draft = this.state.draft;
    this.publish({
      ...draft,
      finalized: false,
      durationMs: Math.max(draft.durationMs, elapsedMs),
      sources: [...draft.sources, { position: draft.sources.length + 1, elapsedMs, text }]
    });
  }
  duration(durationMs: number) {
    this.publish({
      ...this.state.draft,
      durationMs: Math.max(this.state.draft.durationMs, durationMs)
    });
  }
  async refresh(final = false): Promise<void> {
    if (this.running) {
      await this.running;
      if (final && !this.state.error) await this.refresh(true);
      return;
    }
    if (this.abort.signal.aborted || !this.state.draft.sources.length) return;
    const draft = this.state.draft;
    if (
      !draft.job &&
      draft.processedThrough === draft.sources.length &&
      (!final || draft.finalized)
    )
      return;
    this.running = this.analyze(final).finally(() => {
      this.running = null;
    });
    await this.running;
    // A recovered job may predate the stop/tail. Finalize the latest snapshot.
    if (final && !this.state.error && !this.abort.signal.aborted && !this.state.draft.finalized)
      await this.refresh(true);
  }
  private async analyze(final: boolean) {
    this.state = { ...this.state, busy: true, error: '' };
    this.publish();
    let settled = false;
    try {
      let draft = this.state.draft;
      const modelId = draft.job?.modelId ?? this.model();
      if (!this.accountId || !modelId)
        throw new Error('请选择可用的聊天模型以生成实时笔记和纪要；录音转写可继续。');
      const job = draft.job ?? {
        text: meetingAnalysisPrompt(draft, final),
        through: draft.sources.length,
        final,
        modelId
      };
      this.publish({ ...draft, job });
      // Persist the exact request before sending. Unknown outcomes retry it unchanged.
      if (this.state.storageError) throw new Error(this.state.storageError);
      const receipt =
        job.receipt ??
        (await this.ports.submit(`${this.accountId}:meeting:${this.scope}`, draft, job));
      this.publish({ ...this.state.draft, sessionId: receipt.sessionId, job: { ...job, receipt } });
      const deadline = Date.now() + 120000;
      while (!this.abort.signal.aborted) {
        let text: string | null;
        try {
          text = await this.ports.read(receipt, this.abort.signal);
        } catch (error) {
          // Definitive run refusal/failure may be retried as a new input. Network
          // failures keep the accepted receipt, so retry only resumes the read.
          if (error instanceof Error && error.name === 'MeetingRunFailed') settled = true;
          throw error;
        }
        if (text !== null) {
          settled = true;
          const digest = parseMeetingDigest(text, job.through);
          draft = this.state.draft;
          const { job: _job, ...rest } = draft;
          this.publish({
            ...rest,
            digest,
            processedThrough: job.through,
            revision: draft.revision + 1,
            finalized: job.final && job.through === draft.sources.length
          });
          return;
        }
        if (Date.now() > deadline)
          throw new Error('本轮整理仍未完成，可稍后重试读取；不会重复提交已接收的请求。');
        await this.ports.wait(this.abort.signal);
      }
    } catch (error) {
      if (!this.abort.signal.aborted) {
        if (settled) {
          const { job: _job, ...rest } = this.state.draft;
          this.state = { ...this.state, draft: rest };
        }
        this.state = {
          ...this.state,
          error:
            error instanceof Error && error.name !== 'ZodError' && error.name !== 'SyntaxError'
              ? error.message
              : '模型返回的纪要格式不完整，已保留上一版。请重试整理。'
        };
      }
    } finally {
      this.state = { ...this.state, busy: false };
      this.publish();
    }
  }
  tick() {
    if (!this.state.error && this.model() && this.accountId) void this.refresh();
  }
  dispose() {
    this.abort.abort();
  }
}
