import {
  StreamingSpeechCapture,
  type SpeechAudioSource,
  streamingSpeechCaptureSupported
} from '@keeco/components/advanced';
import type { CaptureInterruptionReason } from '@keeco/contracts';

/**
 * Meeting transcription is a long-running policy over the same PCM WebSocket
 * capture used by ordinary voice input. Only stable ASR finals enter the
 * delivery buffer; partial text remains local presentation state.
 */

export interface MeetingTranscriptionSnapshot {
  phase: 'idle' | 'recording' | 'stopping';
  startedAt: number | null;
  /** Stable text already admitted as Collaboration turns. */
  charCount: number;
  /** Stable text waiting for the next durable admission. */
  bufferedChars: number;
  /** Ephemeral ASR hypothesis; never sent to the model. */
  interimText: string;
}

export interface MeetingTranscriptionHandlers {
  onAudioCheckpoint?(value: {
    sequence: number;
    startMs: number;
    endMs: number;
    complete: boolean;
    blob: Blob;
  }): Promise<void>;
  onSnapshot(snapshot: MeetingTranscriptionSnapshot): void;
  onFlush(text: string, elapsedMs: number): void;
  onError(message: string): void;
  onClosed?(): void;
  onStable?(text: string, elapsedMs: number): void;
  onInterrupted?(result: MeetingRecordingResult): void;
}

export interface MeetingRecordingResult {
  audioBlob: Blob | null;
  audioLimitExceeded: boolean;
  remainingText: string;
  elapsedMs: number;
  charCount: number;
  interruption?: CaptureInterruptionReason;
}

const flushIntervalMs = 30_000;
const flushMaxChars = 400;
const meetingRecordingMaxBytes = 10 * 1024 * 1024;
const meetingTranscriptContextRunes = 50_000;
export const meetingDeliveryMaxAttempts = 6;

export function meetingDeliveryRetryDelay(attempts: number): number | null {
  if (attempts >= meetingDeliveryMaxAttempts) return null;
  return Math.max(1, Math.min(attempts, meetingDeliveryMaxAttempts)) * 2_000;
}

export interface MeetingTranscriptSegment {
  stamp: string;
  text: string;
}

export interface MeetingRunMessages {
  /** Exact stable transcript, plus authoritative elapsed-time presentation. */
  userMessage: string;
  /** Instructions and transcript context sent to the model but not impersonated as user copy. */
  modelMessage: string;
}

export function withMeetingInstructions(
  messages: MeetingRunMessages,
  instructions: string
): MeetingRunMessages {
  if (!instructions.trim()) return messages;
  return {
    ...messages,
    modelMessage: `本次会议的主题与整理要求：\n${instructions.trim()}\n\n${messages.modelMessage}`
  };
}

export interface MeetingMessagePresentation {
  label: string;
  content: string;
  responseLabel: string;
}

export function meetingMessagePresentation(value: string): MeetingMessagePresentation | null {
  const message = value.trim();
  const segment = message.match(/^【会议转写 ([^】]+)】\s*([\s\S]*)$/u);
  if (segment) {
    return {
      label: `会议转写 · ${segment[1]}`,
      content: segment[2]?.trim() ?? '',
      responseLabel: `会议要点更新 · ${segment[1]}`
    };
  }
  const completion = message.match(
    /^(结束并生成纪要|语音连接中断，生成纪要|会议录音已停止，生成纪要)(?:\n【会议转写 ([^】]+)】\s*([\s\S]*))?$/u
  );
  if (!completion) return null;
  return {
    label: completion[1] === '结束并生成纪要' ? '会议结束 · 生成完整纪要' : completion[1],
    content: completion[3]?.trim() ?? '',
    responseLabel: '完整会议纪要'
  };
}

function boundedTranscript(segments: readonly MeetingTranscriptSegment[]): string {
  const transcript = segments
    .map((segment) => `【${segment.stamp}】${segment.text.trim()}`)
    .filter(Boolean)
    .join('\n');
  const runes = Array.from(transcript);
  return runes.length <= meetingTranscriptContextRunes
    ? transcript
    : runes.slice(runes.length - meetingTranscriptContextRunes).join('');
}

export function meetingBatchRunMessages(
  segments: readonly MeetingTranscriptSegment[]
): MeetingRunMessages | null {
  const current = segments.at(-1);
  if (!current?.text.trim()) return null;
  const userMessage = `【会议转写 ${current.stamp}】${current.text.trim()}`;
  return {
    userMessage,
    modelMessage: [
      '请根据以下会议文字转写更新滚动会议要点。仅使用转写中明确出现的信息，不补造决定、负责人或日期。',
      '未另行指定结构时，本次回复按“本段新增 / 当前结论 / 待办与负责人 / 待确认”组织；没有信息的小节写“暂无”，保留尚未确认的表述。',
      '输出应精炼但具体，并承接此前轮次已经确认的内容。',
      '<meeting_transcript>',
      boundedTranscript(segments),
      '</meeting_transcript>'
    ].join('\n')
  };
}

export function meetingFinalRunMessages(
  segments: readonly MeetingTranscriptSegment[],
  elapsed: string,
  tail?: MeetingTranscriptSegment
): MeetingRunMessages {
  const userMessage = tail?.text.trim()
    ? `结束并生成纪要\n【会议转写 ${tail.stamp}】${tail.text.trim()}`
    : '结束并生成纪要';
  return {
    userMessage,
    modelMessage: [
      `会议已结束，录制时长 ${elapsed}。请仅根据下面的完整文字转写生成最终会议纪要。`,
      '未另行指定结构时，按“会议概览 / 议题与讨论 / 已确认决定 / 行动项（事项、负责人、期限）/ 待确认问题与风险”组织。',
      '没有明确负责人或期限时标记“待确认”，不要猜测。合并重复内容，并保留关键依据。',
      '<meeting_transcript>',
      boundedTranscript(segments) || '（未识别到稳定文字转写）',
      '</meeting_transcript>'
    ].join('\n')
  };
}

export function meetingTranscriptionSupported(): boolean {
  return streamingSpeechCaptureSupported();
}

export function formatMeetingClock(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0
    ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}

export class MeetingTranscriptionController {
  private capture: StreamingSpeechCapture | null = null;
  private buffer = '';
  private interimText = '';
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private deliveredChars = 0;
  private originPerf: number | null = null;
  private startedAt: number | null = null;
  private phase: MeetingTranscriptionSnapshot['phase'] = 'idle';
  private stopping: Promise<MeetingRecordingResult> | null = null;
  private interrupted = false;

  constructor(
    private readonly handlers: MeetingTranscriptionHandlers,
    private readonly asrModelId?: string,
    private readonly preparedAudio?: SpeechAudioSource
  ) {}

  get snapshot(): MeetingTranscriptionSnapshot {
    return {
      phase: this.phase,
      startedAt: this.startedAt,
      charCount: this.deliveredChars,
      bufferedChars: this.buffer.length,
      interimText: this.interimText
    };
  }

  async start(): Promise<void> {
    if (this.phase !== 'idle') return;
    if (!meetingTranscriptionSupported()) {
      throw new Error(
        '当前浏览器不支持流式语音识别，请改用较新版本的 Chrome / Edge 并通过 HTTPS 或 localhost 访问'
      );
    }
    this.originPerf = null;
    this.stopping = null;
    this.interrupted = false;
    this.startedAt = null;
    this.deliveredChars = 0;
    this.buffer = '';
    this.interimText = '';
    this.phase = 'recording';
    this.emit();
    const capture = new StreamingSpeechCapture(
      {
        onFinal: (text) => {
          if (capture.startedAtPerformance === null) return;
          const stable = text.trim();
          if (!stable) return;
          this.buffer += stable;
          this.handlers.onStable?.(stable, this.elapsedMs());
          this.interimText = '';
          this.emit();
          if (this.buffer.length >= flushMaxChars) this.flush();
        },
        onPartial: (text) => {
          if (capture.startedAtPerformance === null) return;
          this.interimText = text.trim();
          this.emit();
        },
        onError: (message) => this.fail(capture, message),
        onRecordingLimit: () =>
          this.fail(capture, '录音已接近单段容量上限，正在停止并保存。可继续录制下一段。'),
        onEnded: () => {
          this.interimText = '';
          this.emit();
          if (this.phase === 'recording') this.fail(capture, '语音服务已结束，会议录音已停止。');
        }
      },
      {
        ...(this.preparedAudio ? { preparedAudio: this.preparedAudio } : {}),
        recordAudio: true,
        requireAudio: true,
        ...(this.handlers.onAudioCheckpoint
          ? { audioCheckpoint: this.handlers.onAudioCheckpoint }
          : {}),
        maxRecordingBytes: meetingRecordingMaxBytes,
        asrModelId: this.asrModelId
      }
    );
    this.capture = capture;
    try {
      await capture.start();
    } catch (cause) {
      if (this.capture === capture) this.capture = null;
      this.phase = 'idle';
      this.startedAt = null;
      this.emit();
      throw cause;
    }
    if (this.capture !== capture || this.phase !== 'recording')
      throw new Error('录音启动期间已中断，请检查设备或语音服务后重试。');
    this.originPerf = capture.startedAtPerformance ?? performance.now();
    this.startedAt = Date.now() - (performance.now() - this.originPerf);
    this.emit();
    this.flushTimer = setInterval(() => this.flush(), flushIntervalMs);
  }

  stop(): Promise<MeetingRecordingResult> {
    this.stopping ??= this.finish();
    return this.stopping;
  }

  private async finish(): Promise<MeetingRecordingResult> {
    if (this.phase === 'idle') {
      return {
        audioBlob: null,
        audioLimitExceeded: false,
        remainingText: '',
        elapsedMs: 0,
        charCount: 0
      };
    }
    this.phase = 'stopping';
    this.emit();
    if (this.flushTimer) clearInterval(this.flushTimer);
    this.flushTimer = null;
    const elapsedMs = this.elapsedMs();
    const capture = this.capture;
    const result = capture ? await capture.stop() : { audioBlob: null, audioLimitExceeded: false };
    if (this.capture === capture) this.capture = null;
    const response = {
      audioBlob: result.audioBlob,
      audioLimitExceeded: result.audioLimitExceeded,
      remainingText: this.buffer.trim(),
      elapsedMs,
      charCount: this.deliveredChars,
      ...(result.interruption || this.interrupted
        ? { interruption: result.interruption ?? ('speech' as const) }
        : {})
    };
    this.buffer = '';
    this.interimText = '';
    this.phase = 'idle';
    this.startedAt = null;
    this.emit();
    this.handlers.onClosed?.();
    return response;
  }

  /** Release browser resources without emitting UI work during React unmount. */
  dispose(): Promise<void> {
    this.clearFlushTimer();
    const saved = this.capture?.cancel();
    this.capture = null;
    this.buffer = '';
    this.interimText = '';
    this.phase = 'idle';
    this.startedAt = null;
    return Promise.resolve(saved).finally(() => this.preparedAudio?.dispose());
  }

  /** Count text only after the collaboration backend admits its message. */
  acknowledge(characters: number): void {
    if (!Number.isFinite(characters) || characters <= 0) return;
    this.deliveredChars += Math.floor(characters);
    this.emit();
  }

  private flush(): void {
    if (this.phase !== 'recording') return;
    const text = this.buffer.trim();
    if (!text) return;
    this.buffer = '';
    this.handlers.onFlush(text, this.elapsedMs());
    this.emit();
  }

  private emit(): void {
    this.handlers.onSnapshot(this.snapshot);
  }

  private elapsedMs(): number {
    const origin = this.capture?.startedAtPerformance ?? this.originPerf;
    return origin === null ? 0 : Math.max(0, performance.now() - origin);
  }

  private fail(capture: StreamingSpeechCapture, message: string): void {
    if (this.capture !== capture) return;
    this.interrupted = true;
    // Preserve every stable final received before a transport or device error.
    this.flush();
    this.clearFlushTimer();
    this.handlers.onError(message);
    if (this.phase !== 'stopping')
      void this.stop().then((result) => this.handlers.onInterrupted?.(result));
  }

  private clearFlushTimer(): void {
    if (this.flushTimer) clearInterval(this.flushTimer);
    this.flushTimer = null;
  }
}
