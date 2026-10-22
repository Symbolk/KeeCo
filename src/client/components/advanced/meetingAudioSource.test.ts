import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { acquireMeetingAudio } from './meetingAudioSource';

function stream(kinds = ['audio']) {
  const tracks = kinds.map((kind) => ({
    kind,
    readyState: 'live',
    stop: vi.fn(function (this: { readyState: string }) {
      this.readyState = 'ended';
    })
  }));
  return {
    getTracks: () => tracks,
    getAudioTracks: () => tracks.filter((track) => track.kind === 'audio'),
    getVideoTracks: () => tracks.filter((track) => track.kind === 'video'),
    removeTrack: (track: (typeof tracks)[number]) => {
      tracks.splice(tracks.indexOf(track), 1);
    }
  };
}
class Node {
  gain = { value: 1 };
  connect = vi.fn((target) => target);
  disconnect = vi.fn();
}
class Context {
  static instances: Context[] = [];
  state = 'running';
  output = stream();
  createMediaStreamSource = vi.fn(() => new Node());
  createGain = vi.fn(() => new Node());
  createMediaStreamDestination = () => Object.assign(new Node(), { stream: this.output });
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {
    this.state = 'closed';
  });
  constructor() {
    Context.instances.push(this);
  }
}
const display = vi.fn(),
  microphone = vi.fn();
beforeEach(() => {
  Context.instances = [];
  display.mockReset();
  microphone.mockReset();
  vi.stubGlobal('AudioContext', Context);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getDisplayMedia: display,
      getUserMedia: microphone
    }
  });
});
afterEach(() => vi.unstubAllGlobals());

it('requests display audio immediately, discards video and owns both inputs and the mix', async () => {
  const system = stream(['audio', 'video']),
    mic = stream();
  const video = system.getVideoTracks()[0]!;
  display.mockResolvedValue(system);
  microphone.mockResolvedValue(mic);
  const pending = acquireMeetingAudio(new AbortController().signal);
  expect(display).toHaveBeenCalledOnce();
  expect(microphone).not.toHaveBeenCalled();
  const audio = await pending;
  expect(video.stop).toHaveBeenCalledOnce();
  expect(system.getVideoTracks()).toHaveLength(0);
  expect(audio.tracks).toEqual([...system.getAudioTracks(), ...mic.getAudioTracks()]);
  const context = Context.instances[0]!;
  expect(context.createMediaStreamSource.mock.calls).toEqual([[system], [mic]]);
  expect(audio.stream).toBe(context.output);
  expect(context.createGain.mock.results.map((result) => result.value.gain.value)).toEqual([
    0.5, 0.5
  ]);
  audio.dispose();
  audio.dispose();
  for (const input of [system, mic, context.output])
    for (const track of input.getTracks()) expect(track.stop).toHaveBeenCalledOnce();
  expect(context.close).toHaveBeenCalledOnce();
});

it('refuses a video-only grant instead of silently falling back to microphone', async () => {
  const system = stream(['video']);
  const video = system.getTracks()[0]!;
  display.mockResolvedValue(system);
  await expect(acquireMeetingAudio(new AbortController().signal)).rejects.toThrow('未取得系统音轨');
  expect(microphone).not.toHaveBeenCalled();
  expect(video.stop).toHaveBeenCalledOnce();
});

it('releases system capture if microphone permission is denied', async () => {
  const system = stream();
  display.mockResolvedValue(system);
  microphone.mockRejectedValue(new Error('mic denied'));
  await expect(acquireMeetingAudio(new AbortController().signal)).rejects.toThrow('无法采集麦克风');
  expect(system.getTracks()[0]!.stop).toHaveBeenCalledOnce();
});

it.each(['display', 'microphone'])(
  'disposes late %s permission results after cancellation',
  async (stage) => {
    const system = stream(),
      mic = stream();
    const abort = new AbortController();
    let grant!: (value: ReturnType<typeof stream>) => void;
    const permission = new Promise<ReturnType<typeof stream>>((resolve) => {
      grant = resolve;
    });
    display.mockReturnValue(stage === 'display' ? permission : Promise.resolve(system));
    microphone.mockReturnValue(stage === 'microphone' ? permission : Promise.resolve(mic));
    const acquiring = acquireMeetingAudio(abort.signal);
    const rejected = expect(acquiring).rejects.toThrow('录音启动已取消');
    if (stage === 'microphone') await vi.waitFor(() => expect(microphone).toHaveBeenCalledOnce());
    abort.abort();
    grant(stage === 'display' ? system : mic);
    await rejected;
    expect(system.getTracks()[0]!.stop).toHaveBeenCalledOnce();
    if (stage === 'microphone') expect(mic.getTracks()[0]!.stop).toHaveBeenCalledOnce();
    expect(Context.instances).toHaveLength(0);
  }
);
