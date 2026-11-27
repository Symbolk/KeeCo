import { afterEach, expect, it, vi } from 'vitest';

// A video used to report every speech failure as "the provider refused this
// voice, choose another voice". The failing request in that incident never
// reached the provider at all, so the advice sent the user to change
// something that could not fix it. These tests pin each failure class to
// advice that names the action that can actually fix it, and pin that the
// operator log receives the classified detail without the narration.

const adapter = new URL(
  '../packages/plugins/src/modules/knowledge-subscription/engine/host-adapter.mjs',
  import.meta.url
);
const { createPluginEngine, videoFailureGuidance } = await import(adapter.href);

const diagnostic = {
  url: 'https://tts.example.test/v1/audio/speech',
  model: 'qwen3-tts-flash',
  voice: 'Cherry',
  inputChars: 15,
  reason: 'ECONNREFUSED',
  segmentIndex: 0,
  segmentCount: 12
};
const speechError = (code: string, detail: Record<string, unknown> = diagnostic) =>
  Object.assign(new Error(code), { speechDiagnostic: detail });

const report = () => ({ report: '简报内容', imageIds: [], sourceNames: {}, briefId: 'b' });
const answer = { content: JSON.stringify({ segments: ['第一句口播', '第二句口播'] }) };

/**
 * Runs one `knowledge.video` call whose speech synthesis fails with `error`.
 * `video` controls what the host answers when the adapter asks whether video
 * is possible; `calls` collects every host operation in order.
 */
const failingVideo = async (
  error: unknown,
  logged: string[] = [],
  video: { available: boolean } | 'absent' = { available: true },
  calls: string[] = []
) => {
  const engine = await createPluginEngine({
    configuration: {
      bundledInterpreter: import.meta.resolve('pyodide'),
      // A stale snapshot: the page may since have cleared these paths.
      ffmpeg: '/usr/bin/ffmpeg',
      ffprobe: '/usr/bin/ffprobe'
    }
  });
  const host = {
    call: async (operation: string) => {
      calls.push(operation);
      if (operation === 'artifacts.context') return report();
      if (operation === 'model.chat') return answer;
      if (operation === 'video.availability') {
        if (video === 'absent') throw new Error('unexpected host operation: ' + operation);
        return video;
      }
      if (operation === 'speech.synthesize') throw error;
      if (operation === 'progress.report') return null;
      throw new Error('unexpected host operation: ' + operation);
    }
  };
  const error_ = vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
    logged.push(parts.map((part) => String(part)).join(' '));
  });
  try {
    return await engine.call({
      host,
      toolName: 'knowledge.video',
      arguments: {},
      signal: new AbortController().signal,
      assertCurrent: async () => {},
      runId: 'run-' + Math.random()
    });
  } finally {
    error_.mockRestore();
  }
};
const message = (result: { structuredContent?: { message?: string } }) =>
  result.structuredContent?.message ?? '';

afterEach(() => vi.restoreAllMocks());

it('names the action that fixes each failure class', () => {
  const unreachable = videoFailureGuidance('app_host_speech_upstream_unreachable');
  expect(unreachable).toContain('无法连接到语音供应商');
  expect(unreachable).toContain('网络');
  expect(unreachable).not.toContain('换成');

  const rejected = videoFailureGuidance('app_host_speech_upstream_rejected_400');
  expect(rejected).toContain('音色');

  expect(videoFailureGuidance('app_host_speech_upstream_rejected_401')).toContain('身份验证');
  expect(videoFailureGuidance('app_host_speech_upstream_rejected_403')).toContain('身份验证');
  expect(videoFailureGuidance('app_host_speech_upstream_rejected_404')).toContain('接口地址');
  expect(videoFailureGuidance('app_host_speech_upstream_rejected_429')).toContain('稍后重试');
  expect(videoFailureGuidance('app_host_speech_upstream_rejected_503')).toContain('稍后重试');
  expect(videoFailureGuidance('app_host_speech_upstream_interrupted')).toContain('中途断开');
  expect(videoFailureGuidance('knowledge_video_host_unavailable')).toContain('FFmpeg');
});

it('does not tell the user to change the voice when the provider was never reached', async () => {
  const result = await failingVideo(speechError('app_host_speech_upstream_unreachable'));
  expect(result.isError).toBe(true);
  expect(message(result)).toBe(videoFailureGuidance('app_host_speech_upstream_unreachable'));
  expect(message(result)).not.toContain('拒绝了这次配音');
});

it('tells the user to change the voice only when the provider rejected the request', async () => {
  const result = await failingVideo(speechError('app_host_speech_upstream_rejected_400'));
  expect(message(result)).toContain('换成该模型支持的音色');
});

it('logs the classified detail of the failed synthesis, without the narration', async () => {
  const logged: string[] = [];
  await failingVideo(speechError('app_host_speech_upstream_unreachable'), logged);
  const line = logged.find((entry) => entry.startsWith('knowledge video failed:'));
  expect(line).toBeDefined();
  const detail = JSON.parse(line!.slice('knowledge video failed:'.length));
  expect(detail).toMatchObject({
    code: 'app_host_speech_upstream_unreachable',
    tool: 'knowledge.video',
    detail: {
      url: 'https://tts.example.test/v1/audio/speech',
      model: 'qwen3-tts-flash',
      voice: 'Cherry',
      reason: 'ECONNREFUSED',
      segmentIndex: 0,
      segmentCount: 12
    }
  });
  expect(line).not.toContain('口播');
});

it('keeps only known diagnostic keys, so nothing else can ride into the log', async () => {
  const logged: string[] = [];
  const result = await failingVideo(
    speechError('app_host_speech_upstream_rejected_400', {
      ...diagnostic,
      input: '不应进入日志的口播正文',
      authorization: 'Bearer sk-live-secret',
      nested: { secret: 'x' }
    } as Record<string, unknown>),
    logged
  );
  const line = logged.find((entry) => entry.startsWith('knowledge video failed:'))!;
  expect(line).not.toContain('口播正文');
  expect(line).not.toContain('sk-live-secret');
  expect(JSON.stringify(result)).not.toContain('口播正文');
  expect(JSON.stringify(result)).not.toContain('sk-live-secret');
});

it('still reports an unclassified failure with the generic retry advice', async () => {
  const result = await failingVideo(new Error('something unexpected'));
  expect(message(result)).toContain('本次视频未完成');
});

// The page owns the FFmpeg paths and applies edits at once. The adapter used to
// trust the registration snapshot, so a path cleared on the page still let a
// video run. The host is now asked whether video is possible right now.
it('stops before any narration when the host says video is unavailable', async () => {
  const calls: string[] = [];
  const result = await failingVideo(
    new Error('must not be reached'),
    [],
    { available: false },
    calls
  );
  expect(result.isError).toBe(true);
  expect(message(result)).toBe(videoFailureGuidance('knowledge_video_host_unavailable'));
  expect(message(result)).toContain('FFmpeg');
  // Asked first, and nothing expensive was started once the answer was no.
  expect(calls[0]).toBe('video.availability');
  expect(calls).not.toContain('artifacts.context');
  expect(calls).not.toContain('model.chat');
  expect(calls).not.toContain('speech.synthesize');
  expect(calls).not.toContain('video.render');
});

it('treats a host that cannot answer as unavailable instead of using the stale snapshot', async () => {
  const calls: string[] = [];
  const result = await failingVideo(new Error('must not be reached'), [], 'absent', calls);
  expect(result.isError).toBe(true);
  expect(message(result)).toBe(videoFailureGuidance('knowledge_video_host_unavailable'));
  expect(calls).not.toContain('speech.synthesize');
});

it('runs the video when the host confirms it is available', async () => {
  const calls: string[] = [];
  const result = await failingVideo(
    speechError('app_host_speech_upstream_unreachable'),
    [],
    {
      available: true
    },
    calls
  );
  // Availability is asked before the pipeline reads the brief or writes the script.
  expect(calls[0]).toBe('video.availability');
  expect(calls).toContain('artifacts.context');
  expect(calls).toContain('model.chat');
  expect(calls).toContain('speech.synthesize');
  expect(message(result)).toBe(videoFailureGuidance('app_host_speech_upstream_unreachable'));
});
