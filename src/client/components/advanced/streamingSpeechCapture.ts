import { ASRStreamClient } from '../../shared/api/asrStream';
import { readHostBridge } from '../../shared/host/hostBridge';
// Keep the worklet on the page origin under script-src 'self'. Small assets must
// not be inlined as data: URLs, which the production CSP also rejects.
import captureWorkletURL from './asrCapture.worklet.js?url&no-inline';

const endGraceMs = 15_000;

export interface StreamingSpeechCaptureHandlers {
  onFinal(text: string): void;
  onPartial(text: string): void;
  onError(message: string): void;
  onEnded?(): void;
  onRecordingLimit?(): void;
}

export interface StreamingSpeechCaptureOptions {
  asrModelId?: string | undefined;
  /** Keep a local WebM/Opus copy while sending PCM frames to ASR. */
  recordAudio?: boolean;
  /** Discard the optional local copy once it exceeds this bound. */
  maxRecordingBytes?: number;
}

export interface StreamingSpeechCaptureResult {
  audioBlob: Blob | null;
  audioLimitExceeded: boolean;
}

export function streamingSpeechCaptureSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (!window.isSecureContext) return false;
  return (
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof window.AudioContext === 'function' &&
    typeof AudioWorkletNode === 'function'
  );
}

export function streamingSpeechCaptureUnsupportedMessage(): string {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return '语音识别只在 HTTPS 环境下可用，当前是不安全的 HTTP 连接';
  }
  return '当前浏览器不支持麦克风流式采集，请改用较新版本的 Chrome、Edge 或 Safari';
}

export function streamingSpeechCaptureErrorMessage(cause: unknown): string {
  const name =
    typeof DOMException !== 'undefined' && cause instanceof DOMException ? cause.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    if (readHostBridge()) {
      return '无法访问麦克风，请在系统设置的隐私权限中允许 KeeCo 使用麦克风，然后重启应用重试';
    }
    return '麦克风权限被拒绝，请在浏览器设置中允许后重试';
  }
  if (name === 'NotFoundError') return '未检测到可用的麦克风';
  return cause instanceof Error && cause.message
    ? cause.message
    : readHostBridge()
      ? '无法启动麦克风采集，请检查系统麦克风权限后重试'
      : '无法启动麦克风采集，请确认浏览器权限后重试';
}

/**
 * One browser capture path for short voice input and long-running meetings.
 * Audio is sampled once, then routed to the ASR WebSocket as PCM16LE/16k/mono;
 * meetings may additionally retain the original MediaStream as WebM/Opus.
 */
export class StreamingSpeechCapture {
  private client: ASRStreamClient | null = null;
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private node: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;
  private recorder: MediaRecorder | null = null;
  private recorderMimeType = 'audio/webm';
  private chunks: Blob[] = [];
  private recordedBytes = 0;
  private recordingLimitExceeded = false;
  private recordingLimitNotified = false;
  private active = false;
  private stopping: Promise<StreamingSpeechCaptureResult> | null = null;
  private acceptingEvents = false;
  private ended: Promise<void> = Promise.resolve();
  private resolveEnded: (() => void) | null = null;
  private resolveWorkletFlush: (() => void) | null = null;

  constructor(
    private readonly handlers: StreamingSpeechCaptureHandlers,
    private readonly options: StreamingSpeechCaptureOptions = {}
  ) {}

  async start(): Promise<void> {
    if (this.active) return;
    if (!streamingSpeechCaptureSupported()) {
      throw new Error(streamingSpeechCaptureUnsupportedMessage());
    }
    this.active = true;
    this.stopping = null;
    this.acceptingEvents = true;
    this.chunks = [];
    this.recordedBytes = 0;
    this.recordingLimitExceeded = false;
    this.recordingLimitNotified = false;
    this.ended = new Promise<void>((resolve) => {
      this.resolveEnded = resolve;
    });
    const client = new ASRStreamClient((event) => {
      if (!this.acceptingEvents) return;
      if (event.type === 'final') {
        if (event.text.trim()) this.handlers.onFinal(event.text);
        return;
      }
      if (event.type === 'partial') {
        this.handlers.onPartial(event.text);
        return;
      }
      if (event.type === 'ended') {
        this.handlers.onPartial('');
        this.resolveEndedOnce();
        this.handlers.onEnded?.();
        return;
      }
      if (event.type === 'error') this.fail(event.message);
    }, this.options.asrModelId);
    this.client = client;
    try {
      await client.open();
      if (!this.active) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!this.active) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.stream = stream;
      if (this.options.recordAudio) this.startRecorder(stream);

      const context = new AudioContext();
      this.context = context;
      await context.resume();
      await context.audioWorklet.addModule(captureWorkletURL);
      if (!this.active) return;
      const source = context.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(context, 'asr-capture-processor');
      const sink = context.createGain();
      sink.gain.value = 0;
      node.port.onmessage = (event: MessageEvent<unknown>) => {
        const frame = event.data;
        if (frame instanceof Int16Array || frame instanceof ArrayBuffer) {
          this.client?.sendAudio(frame);
        } else if (
          frame &&
          typeof frame === 'object' &&
          'type' in frame &&
          frame.type === 'flushed'
        ) {
          this.resolveWorkletFlushOnce();
        }
      };
      source.connect(node);
      node.connect(sink);
      sink.connect(context.destination);
      this.source = source;
      this.node = node;
      this.sink = sink;
    } catch (cause) {
      const message = streamingSpeechCaptureErrorMessage(cause);
      this.cancel();
      throw new Error(message, { cause });
    }
  }

  stop(): Promise<StreamingSpeechCaptureResult> {
    this.stopping ??= this.finishCapture();
    return this.stopping;
  }

  private async finishCapture(): Promise<StreamingSpeechCaptureResult> {
    if (!this.stream) {
      this.cancel();
      return { audioBlob: null, audioLimitExceeded: this.recordingLimitExceeded };
    }
    if (!this.active && !this.client && !this.recorder) {
      return { audioBlob: null, audioLimitExceeded: this.recordingLimitExceeded };
    }
    this.active = false;
    const audio = this.stopRecorder();
    await this.flushPendingAudio();
    this.teardownGraph();
    const client = this.client;
    if (client) client.stop();
    let timeout: ReturnType<typeof globalThis.setTimeout> | undefined;
    await Promise.race([
      this.ended,
      new Promise<void>((resolve) => {
        timeout = globalThis.setTimeout(() => {
          this.fail('等待语音识别结果超时，请检查服务后重试');
          resolve();
        }, endGraceMs);
      })
    ]);
    globalThis.clearTimeout(timeout);
    client?.close();
    if (this.client === client) this.client = null;
    this.acceptingEvents = false;
    this.resolveEndedOnce();
    return {
      audioBlob: await audio,
      audioLimitExceeded: this.recordingLimitExceeded
    };
  }

  cancel(): void {
    this.active = false;
    this.acceptingEvents = false;
    this.resolveEndedOnce();
    this.discardRecorder();
    this.chunks = [];
    this.teardownGraph();
    this.client?.close();
    this.client = null;
  }

  private fail(message: string): void {
    if (!this.acceptingEvents) return;
    this.active = false;
    this.acceptingEvents = false;
    this.resolveEndedOnce();
    const audio = this.stopRecorder();
    this.stopping ??= audio.then((audioBlob) => ({
      audioBlob,
      audioLimitExceeded: this.recordingLimitExceeded
    }));
    this.teardownGraph();
    this.client?.close();
    this.client = null;
    this.handlers.onError(message);
  }

  private resolveEndedOnce(): void {
    const resolve = this.resolveEnded;
    this.resolveEnded = null;
    resolve?.();
  }

  private flushPendingAudio(): Promise<void> {
    const node = this.node;
    if (!node) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const timer = globalThis.setTimeout(() => {
        if (this.resolveWorkletFlush === settle) this.resolveWorkletFlush = null;
        resolve();
      }, 250);
      const settle = () => {
        globalThis.clearTimeout(timer);
        if (this.resolveWorkletFlush === settle) this.resolveWorkletFlush = null;
        resolve();
      };
      this.resolveWorkletFlush = settle;
      try {
        node.port.postMessage({ type: 'flush' });
      } catch {
        settle();
      }
    });
  }

  private resolveWorkletFlushOnce(): void {
    this.resolveWorkletFlush?.();
  }

  private startRecorder(stream: MediaStream): void {
    if (typeof MediaRecorder === 'undefined') return;
    try {
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      this.recorderMimeType = mimeType;
      const recorder = new MediaRecorder(stream, { mimeType });
      recorder.ondataavailable = (event) => {
        if (event.data.size <= 0 || this.recordingLimitExceeded) return;
        const limit = this.options.maxRecordingBytes ?? 0;
        if (limit > 0 && this.recordedBytes + event.data.size > limit) {
          this.recordingLimitExceeded = true;
          this.recordedBytes = 0;
          this.chunks = [];
          try {
            recorder.stop();
          } catch {
            // The optional recorder may already be stopping; ASR continues.
          }
          return;
        }
        this.recordedBytes += event.data.size;
        this.chunks.push(event.data);
        // Leave room for the final recorder chunk while the meeting stops.
        if (limit > 0 && this.recordedBytes >= limit * 0.9 && !this.recordingLimitNotified) {
          this.recordingLimitNotified = true;
          this.handlers.onRecordingLimit?.();
        }
      };
      recorder.start(1_000);
      this.recorder = recorder;
    } catch {
      this.recorder = null;
    }
  }

  private stopRecorder(): Promise<Blob | null> {
    const recorder = this.recorder;
    this.recorder = null;
    if (!recorder) return Promise.resolve(null);
    if (recorder.state === 'inactive') return Promise.resolve(this.recordingBlob());
    return new Promise<Blob | null>((resolve) => {
      recorder.addEventListener('stop', () => resolve(this.recordingBlob()), { once: true });
      recorder.addEventListener('error', () => resolve(this.recordingBlob()), { once: true });
      try {
        recorder.stop();
      } catch {
        resolve(this.recordingBlob());
      }
    });
  }

  private discardRecorder(): void {
    const recorder = this.recorder;
    this.recorder = null;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Recording is best-effort and must never keep the microphone alive.
      }
    }
  }

  private recordingBlob(): Blob | null {
    return !this.recordingLimitExceeded && this.chunks.length
      ? new Blob(this.chunks, { type: this.recorderMimeType })
      : null;
  }

  private teardownGraph(): void {
    this.resolveWorkletFlushOnce();
    if (this.node) this.node.port.onmessage = null;
    for (const graphNode of [this.source, this.node, this.sink]) {
      try {
        graphNode?.disconnect();
      } catch {
        // The browser may already have torn down the audio graph.
      }
    }
    this.source = null;
    this.node = null;
    this.sink = null;
    const context = this.context;
    this.context = null;
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }
}
