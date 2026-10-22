import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SegmentedAudioRecorder, type AudioCheckpoint } from './segmentedAudioRecorder';

class Recorder extends EventTarget {
  static instances: Recorder[] = [];
  static isTypeSupported = () => true;
  state = 'inactive';
  ondataavailable?: (event: { data: Blob }) => void;
  constructor() {
    super();
    Recorder.instances.push(this);
  }
  start() {
    this.state = 'recording';
  }
  data(text: string) {
    this.ondataavailable?.({ data: new Blob([text]) });
  }
  stop() {
    this.data('tail');
    this.state = 'inactive';
    this.dispatchEvent(new Event('stop'));
  }
}
beforeEach(() => {
  Recorder.instances = [];
  vi.useFakeTimers();
  vi.stubGlobal('MediaRecorder', Recorder);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('checkpoints original bytes, rotates without touching tracks, and seals every segment once', async () => {
  const snapshots: AudioCheckpoint[] = [];
  const track = { stop: vi.fn() };
  const recorder = new SegmentedAudioRecorder(
    { getTracks: () => [track] } as unknown as MediaStream,
    async (value) => {
      snapshots.push(value);
    },
    vi.fn(),
    1000
  );
  recorder.start();
  Recorder.instances[0]!.data('first');
  await vi.advanceTimersByTimeAsync(1000);
  expect(Recorder.instances).toHaveLength(2);
  expect(Recorder.instances[1]!.state).toBe('recording');
  Recorder.instances[1]!.data('second');
  await recorder.stop();
  expect(track.stop).not.toHaveBeenCalled();
  const sealed = snapshots.filter((value) => value.complete);
  expect(sealed.map((value) => value.sequence)).toEqual([0, 1]);
  expect(sealed.map((value) => value.blob.size)).toEqual([9, 10]);
  expect(snapshots.some((value) => !value.complete && value.blob.size === 5)).toBe(true);
  await vi.advanceTimersByTimeAsync(5000);
  expect(Recorder.instances).toHaveLength(2);
});

it('waits for durable checkpoints before resolving stop', async () => {
  let release!: () => void;
  let first = true;
  const save = vi.fn(async () => {
    if (first) {
      first = false;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
  });
  const recorder = new SegmentedAudioRecorder({} as MediaStream, save, vi.fn());
  recorder.start();
  Recorder.instances[0]!.data('speech');
  let finished = false;
  const stopped = recorder.stop().then(() => {
    finished = true;
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(finished).toBe(false);
  release();
  await stopped;
  expect(save.mock.calls).toHaveLength(3);
});

it('rotates on received audio when the scheduled rotation timer has not fired', async () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(5000);
  const saved: AudioCheckpoint[] = [];
  const recorder = new SegmentedAudioRecorder(
    {} as MediaStream,
    async (value) => {
      saved.push(value);
    },
    vi.fn()
  );
  recorder.start(5000);
  // Advance the capture clock without running the scheduled timeout.
  now.mockReturnValue(66000);
  Recorder.instances[0]!.data('first');
  await vi.advanceTimersByTimeAsync(0);
  expect(Recorder.instances).toHaveLength(2);
  expect(Recorder.instances[0]!.state).toBe('inactive');
  expect(saved.find((value) => value.complete)?.endMs).toBe(61000);
  await recorder.stop();
  await vi.advanceTimersByTimeAsync(60000);
  expect(Recorder.instances).toHaveLength(2);
});

it('marks a missing recorder stop event incomplete instead of waiting forever', async () => {
  const save = vi.fn(async (_value: AudioCheckpoint) => {});
  const error = vi.fn();
  const recorder = new SegmentedAudioRecorder({} as MediaStream, save, error);
  recorder.start();
  Recorder.instances[0]!.data('speech');
  vi.spyOn(Recorder.instances[0]!, 'stop').mockImplementation(() => {});
  const stopped = recorder.stop();
  await vi.advanceTimersByTimeAsync(5000);
  await stopped;
  expect(error).toHaveBeenCalledWith(expect.stringContaining('超时'));
  expect(save.mock.lastCall?.[0].complete).toBe(false);
});

it('keeps the last data event following an encoder error that already marked it inactive', async () => {
  const saved: AudioCheckpoint[] = [];
  let stopping: Promise<void> | undefined;
  const recorder = new SegmentedAudioRecorder(
    {} as MediaStream,
    async (value) => {
      saved.push(value);
    },
    () => {
      stopping = recorder.stop();
    }
  );
  recorder.start();
  const encoder = Recorder.instances[0]!;
  encoder.data('head');
  encoder.state = 'inactive';
  encoder.dispatchEvent(new Event('error'));
  encoder.data('tail');
  encoder.dispatchEvent(new Event('stop'));
  await stopping;
  expect(saved.at(-1)?.blob.size).toBe(8);
  expect(saved.at(-1)?.complete).toBe(false);
});
