import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const asr = vi.hoisted(() => ({
  instances: [] as Array<{
    emit: (event: unknown) => void;
    open: ReturnType<typeof vi.fn>;
    sendAudio: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  }>
}));

vi.mock('../../shared/api/asrStream', () => ({
  ASRStreamClient: class ASRStreamClientMock {
    open = vi.fn().mockResolvedValue(undefined);
    sendAudio = vi.fn();
    close = vi.fn();
    stop = vi.fn(() => {
      this.emit({ type: 'final', text: '最终文本' });
      this.emit({ type: 'ended' });
    });

    constructor(private readonly listener: (event: unknown) => void) {
      asr.instances.push(this);
    }

    emit(event: unknown) {
      this.listener(event);
    }
  }
}));

import { StreamingSpeechCapture, streamingSpeechCaptureSupported } from './streamingSpeechCapture';

class GraphNode {
  connects: unknown[] = [];
  disconnect = vi.fn();

  connect(target: unknown) {
    this.connects.push(target);
    return target;
  }
}

class FakeWorkletNode extends GraphNode {
  static instances: FakeWorkletNode[] = [];
  port = {
    onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
    postMessage: vi.fn((message: unknown) => {
      if (message && typeof message === 'object' && 'type' in message && message.type === 'flush') {
        queueMicrotask(() =>
          this.port.onmessage?.({ data: { type: 'flushed' } } as MessageEvent<unknown>)
        );
      }
    })
  };

  constructor() {
    super();
    FakeWorkletNode.instances.push(this);
  }
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  state: AudioContextState = 'running';
  destination = new GraphNode() as unknown as AudioDestinationNode;
  source = new GraphNode();
  gain = Object.assign(new GraphNode(), { gain: { value: 1 } });
  audioWorklet = {
    addModule: vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined)
  };
  close = vi.fn().mockResolvedValue(undefined);

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  createMediaStreamSource() {
    return this.source as unknown as MediaStreamAudioSourceNode;
  }

  createGain() {
    return this.gain as unknown as GainNode;
  }
}

class FakeMediaRecorder {
  static instances: FakeMediaRecorder[] = [];
  static isTypeSupported = vi.fn(() => true);
  state: RecordingState = 'inactive';
  ondataavailable: ((event: BlobEvent) => void) | null = null;
  private readonly listeners = new Map<string, Array<EventListenerOrEventListenerObject>>();

  constructor() {
    FakeMediaRecorder.instances.push(this);
  }

  start() {
    this.state = 'recording';
  }

  stop() {
    this.state = 'inactive';
    for (const listener of this.listeners.get('stop') ?? []) {
      if (typeof listener === 'function') listener(new Event('stop'));
      else listener.handleEvent(new Event('stop'));
    }
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  emitData(data: Blob) {
    this.ondataavailable?.({ data } as BlobEvent);
  }
}

describe('StreamingSpeechCapture', () => {
  const track = { stop: vi.fn() };

  beforeEach(() => {
    asr.instances = [];
    FakeWorkletNode.instances = [];
    FakeAudioContext.instances = [];
    FakeMediaRecorder.instances = [];
    track.stop.mockClear();
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [track] })
      }
    });
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('connects the microphone source, streams PCM frames, and keeps final text through stop', async () => {
    const onFinal = vi.fn();
    const onPartial = vi.fn();
    const capture = new StreamingSpeechCapture({
      onFinal,
      onPartial,
      onError: vi.fn()
    });

    expect(streamingSpeechCaptureSupported()).toBe(true);
    await capture.start();
    const context = FakeAudioContext.instances[0]!;
    const worklet = FakeWorkletNode.instances[0]!;
    const moduleURL = new URL(
      context.audioWorklet.addModule.mock.calls[0]![0],
      window.location.href
    );
    expect(moduleURL.protocol).toBe(window.location.protocol);
    expect(moduleURL.origin).toBe(window.location.origin);
    expect(context.source.connects[0]).toBe(worklet);
    expect(worklet.connects[0]).toBe(context.gain);

    const frame = new Int16Array([1, -2, 3]);
    worklet.port.onmessage?.({ data: frame } as MessageEvent<Int16Array>);
    expect(asr.instances[0]!.sendAudio).toHaveBeenCalledWith(frame);
    asr.instances[0]!.emit({ type: 'partial', text: '临时' });
    expect(onPartial).toHaveBeenCalledWith('临时');

    await expect(capture.stop()).resolves.toEqual({
      audioBlob: null,
      audioLimitExceeded: false
    });
    expect(onFinal).toHaveBeenCalledWith('最终文本');
    expect(asr.instances[0]!.stop).toHaveBeenCalledTimes(1);
    expect(asr.instances[0]!.close).toHaveBeenCalledTimes(1);
    expect(worklet.port.postMessage).toHaveBeenCalledWith({ type: 'flush' });
    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it('bounds the optional local recording without interrupting ASR capture', async () => {
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    const capture = new StreamingSpeechCapture(
      { onFinal: vi.fn(), onPartial: vi.fn(), onError: vi.fn() },
      { recordAudio: true, maxRecordingBytes: 4 }
    );

    await capture.start();
    const recorder = FakeMediaRecorder.instances[0]!;
    recorder.emitData(new Blob(['1234']));
    recorder.emitData(new Blob(['5']));
    expect(recorder.state).toBe('inactive');

    await expect(capture.stop()).resolves.toEqual({
      audioBlob: null,
      audioLimitExceeded: true
    });
    expect(asr.instances[0]!.stop).toHaveBeenCalledTimes(1);
  });
});
