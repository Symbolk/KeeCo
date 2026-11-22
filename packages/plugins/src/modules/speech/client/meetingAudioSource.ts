/** Owned input shared by the meeting recorder and streaming recognizer. */
export interface SpeechAudioSource {
  stream: MediaStream;
  tracks: MediaStreamTrack[];
  context?: AudioContext;
  dispose(): void;
}

/** Call directly from the user's click, before awaiting server requests. */
export async function acquireSpeechAudio(
  signal: AbortSignal,
  source: 'microphone' | 'system-and-microphone' = 'system-and-microphone'
): Promise<SpeechAudioSource> {
  const streams: MediaStream[] = [];
  const nodes: AudioNode[] = [];
  let context: AudioContext | undefined;
  let disposed = false;
  let cancelPending: (() => void) | undefined;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cancelPending?.();
    signal.removeEventListener('abort', dispose);
    for (const stream of streams) stream.getTracks().forEach((track) => track.stop());
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        /* A browser teardown may already have disconnected it. */
      }
    }
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
  };
  const adopt = (stream: MediaStream) => {
    if (disposed || signal.aborted) {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error('录音启动已取消');
    }
    streams.push(stream);
    return stream;
  };
  const waitFor = async <T>(
    request: Promise<T>,
    message = '等待音频授权超时，请完成系统授权后重试'
  ) => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const cancelled = new Promise<never>((_, reject) => {
      cancelPending = () => reject(new Error('录音启动已取消'));
      timeout = setTimeout(() => {
        reject(new Error(message));
        dispose();
      }, 60_000);
    });
    try {
      return await Promise.race([request, cancelled]);
    } finally {
      clearTimeout(timeout);
      cancelPending = undefined;
    }
  };
  signal.addEventListener('abort', dispose, { once: true });
  try {
    if (signal.aborted) throw new Error('录音启动已取消');
    let display: MediaStream | undefined;
    if (source === 'system-and-microphone') {
      try {
        // Chromium requires video for display capture. The trusted host grants
        // only its own window; video is discarded immediately and never recorded.
        display = await waitFor(
          navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }).then(adopt)
        );
      } catch (cause) {
        if (signal.aborted) throw new Error('录音启动已取消', { cause });
        if (cause instanceof Error && cause.message.includes('授权超时')) throw cause;
        throw new Error('无法采集系统声音，请检查系统音频录制权限后重试', { cause });
      }
      if (!display) throw new Error('未取得系统音轨，请检查系统音频录制权限后重试');
      for (const track of display.getVideoTracks()) {
        track.stop();
        display.removeTrack(track);
      }
      if (!display.getAudioTracks().some((track) => track.readyState === 'live'))
        throw new Error('未取得系统音轨，请检查系统音频录制权限后重试');
    }
    let microphone: MediaStream;
    try {
      // Adopt even late grants so cancelled/timed-out requests release their tracks.
      microphone = await waitFor(navigator.mediaDevices.getUserMedia({ audio: true }).then(adopt));
    } catch (cause) {
      if (signal.aborted) throw new Error('录音启动已取消', { cause });
      if (cause instanceof Error && cause.message.includes('授权超时')) throw cause;
      throw new Error('无法采集麦克风，请检查系统麦克风权限后重试', { cause });
    }
    const inputs = display ? [display, microphone] : [microphone];
    const tracks = inputs.flatMap((input) => input.getAudioTracks());
    if (!microphone.getAudioTracks().length || tracks.some((track) => track.readyState !== 'live'))
      throw new Error('音频设备已断开，请检查后重试');
    if (!display) return { stream: microphone, tracks, dispose };
    context = new AudioContext();
    const destination = context.createMediaStreamDestination();
    streams.push(destination.stream);
    nodes.push(destination);
    for (const stream of inputs) {
      const source = context.createMediaStreamSource(stream);
      const gain = context.createGain();
      gain.gain.value = 1 / inputs.length;
      source.connect(gain).connect(destination);
      nodes.push(source, gain);
    }
    await waitFor(context.resume(), '音频设备启动超时，请检查设备后重试');
    if (disposed || signal.aborted) throw new Error('录音启动已取消');
    return { stream: destination.stream, tracks, context, dispose };
  } catch (cause) {
    dispose();
    throw cause;
  }
}

export { acquireSpeechAudio as acquireMeetingAudio };
