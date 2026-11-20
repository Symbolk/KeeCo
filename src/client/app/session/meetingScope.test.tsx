import { saveSpeechModel, speechModelPreferenceKey } from '@keeco/shared/api/speechModelPreference';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptyMeetingDraft, type SessionMeeting } from '@keeco/contracts';
import type { MeetingTranscriptionHandlers } from '../../../../packages/plugins/src/modules/meeting/client/transcription';

const mocks = vi.hoisted(() => ({
  acquire: vi.fn(),
  upload: vi.fn(),
  audioBlob: null as Blob | null,
  stopped: false,
  command: vi.fn(),
  query: vi.fn(),
  start: vi.fn(),
  release: vi.fn(),
  lock: vi.fn(),
  speechModels: vi.fn(),
  captures: [] as Array<{
    handlers: MeetingTranscriptionHandlers;
    modelId?: string;
    dispose: ReturnType<typeof vi.fn>;
  }>
}));
vi.mock('@keeco/components/advanced', () => ({ acquireMeetingAudio: mocks.acquire }));
vi.mock('@keeco/shared/api', () => ({
  apiCommand: mocks.command,
  apiQuery: mocks.query,
  uploadMeetingAudio: mocks.upload
}));
vi.mock('@keeco/plugins/builtin/speech/client/api/asrStream', () => ({
  fetchAsrPreference: async () => ({ mode: 'stream', configured: true }),
  fetchSpeechModels: mocks.speechModels
}));
vi.mock('../../../../packages/plugins/src/modules/meeting/client/useSpeechConfiguration', () => ({
  useSpeechConfiguration: () => 'configured'
}));
vi.mock('../../../../packages/plugins/src/modules/meeting/client/runtime', () => {
  const binding = { assertActive() {}, acquire: () => () => {} };
  return { useMeetingUIBinding: () => binding };
});
vi.mock('../../../../packages/plugins/src/modules/meeting/client/audioJournal', () => ({
  openMeetingAudioStore: async () => ({}),
  lockMeetingAudio: () => mocks.lock(),
  MeetingAudioJournal: class {
    pending = async () => [];
    status = async () => ({ count: 0, blocked: [] });
    drain = async () => {};
    checkpoint = async () => {};
  }
}));
vi.mock('../../../../packages/plugins/src/modules/meeting/client/transcription', () => ({
  MeetingTranscriptionController: class {
    get snapshot() {
      return { startedAt: Date.now() };
    }
    dispose = vi.fn(async () => {});
    constructor(
      readonly handlers: MeetingTranscriptionHandlers,
      readonly modelId?: string
    ) {
      mocks.captures.push(this);
    }
    start = () => mocks.start();
    stop = async () => {
      mocks.stopped = true;
      return {
        audioBlob: mocks.audioBlob,
        audioLimitExceeded: false,
        remainingText: '',
        elapsedMs: 1000,
        charCount: 0
      };
    };
  }
}));
import { useUnifiedMeeting } from '../../../../packages/plugins/src/modules/meeting/client/useUnifiedMeeting';
import { MeetingRuntimeProvider, useResidentMeeting } from './MeetingRuntime';
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { accountId: 'owner', tenantId: 'tenant', id: 'member' } })
}));
vi.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: '/session/B' }),
  useNavigate: () => vi.fn()
}));

function record(sessionId: string): SessionMeeting {
  return {
    ...emptyMeetingDraft(),
    id: `meeting-${sessionId}`,
    sessionId,
    captureId: `capture-${sessionId}`,
    status: 'paused',
    audioIds: [],
    feedback: [],
    analysis: 'idle',
    error: '',
    createdAt: '2026-10-22T00:00:00Z',
    updatedAt: '2026-10-22T00:00:00Z'
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.captures = [];
  mocks.audioBlob = null;
  mocks.stopped = false;
  mocks.upload.mockReset().mockResolvedValue({ id: 'original-attachment' });
  mocks.acquire.mockReset().mockResolvedValue({ dispose: vi.fn(), tracks: [] });
  mocks.speechModels.mockResolvedValue([]);
  mocks.start.mockResolvedValue(undefined);
  mocks.lock.mockResolvedValue(mocks.release);
  mocks.query.mockImplementation(async (path: string) => ({
    meeting: record(path.split('/')[4]!)
  }));
  mocks.command.mockImplementation(async (path: string, body: { action: string }) => ({
    meeting: {
      ...record(path.split('/')[4]!),
      ...(body.action === 'start' ? { status: 'recording' } : {})
    }
  }));
});
function hook() {
  return renderHook(({ session, account }) => useUnifiedMeeting(session, account, true), {
    initialProps: { session: 'A', account: 'owner' }
  });
}

it('does not let an old append response drain the new session queue or strand its capture', async () => {
  const { result, rerender } = hook();
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  await act(() => result.current.start());
  let finishOld!: (value: { meeting: SessionMeeting }) => void;
  mocks.command.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishOld = resolve;
      })
  );
  act(() => mocks.captures[0]!.handlers.onStable?.('A 的未完成写入', 1000));
  await waitFor(() => expect(finishOld).toBeTypeOf('function'));
  rerender({ session: 'B', account: 'owner' });
  await waitFor(() => expect(result.current.record?.sessionId).toBe('B'));
  await act(() => result.current.start());
  act(() => mocks.captures[1]!.handlers.onStable?.('B 的原文', 1000));
  await waitFor(() =>
    expect(mocks.command).toHaveBeenCalledWith(
      '/api/v1/sessions/B/meeting',
      expect.objectContaining({ action: 'append', text: 'B 的原文' }),
      expect.objectContaining({ query: expect.any(Object) })
    )
  );
  await act(async () => finishOld({ meeting: record('A') }));
  expect(result.current.record?.sessionId).toBe('B');
  expect(result.current.error).toBe('');
  expect(result.current.recording).toBe(true);
  expect(localStorage.getItem('keeco.meeting.pending.owner.A')).toContain('A 的未完成写入');
  expect(localStorage.getItem('keeco.meeting.pending.owner.B')).toBe('[]');
});

it('rejects old callbacks after A -> B -> A and after unmount', async () => {
  const { result, rerender, unmount } = hook();
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  await act(() => result.current.start());
  const old = mocks.captures[0]!;
  rerender({ session: 'B', account: 'owner' });
  rerender({ session: 'A', account: 'owner' });
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  const before = mocks.command.mock.calls.length;
  await act(async () => {
    old.handlers.onStable?.('旧实例的迟到原文', 9999);
    old.handlers.onInterrupted?.({
      audioBlob: null,
      audioLimitExceeded: false,
      remainingText: '',
      elapsedMs: 9999,
      charCount: 0,
      interruption: 'speech'
    });
  });
  expect(mocks.command).toHaveBeenCalledTimes(before);
  expect(result.current.recording).toBe(false);
  expect(result.current.busy).toBe(false);
  unmount();
  old.handlers.onStable?.('卸载后原文', 10000);
  expect(mocks.command).toHaveBeenCalledTimes(before);
});

it('does not dispose the new account capture when an old microphone start rejects late', async () => {
  let rejectOld!: (error: Error) => void;
  mocks.start.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectOld = reject;
      })
  );
  const { result, rerender } = hook();
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  let oldStart!: Promise<void>;
  act(() => {
    oldStart = result.current.start();
  });
  await waitFor(() => expect(rejectOld).toBeTypeOf('function'));
  rerender({ session: 'B', account: 'another-owner' });
  await waitFor(() => expect(result.current.record?.sessionId).toBe('B'));
  await act(() => result.current.start());
  const next = mocks.captures[1]!;
  await act(async () => {
    rejectOld(new Error('late microphone failure'));
    await oldStart;
  });
  expect(next.dispose).not.toHaveBeenCalled();
  expect(result.current.recording).toBe(true);
  expect(result.current.startError).toBe('');
});

it('does not show a late analysis failure in another session', async () => {
  const { result, rerender } = hook();
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  act(() => result.current.setAnalysisModel('test-model'));
  await act(() => result.current.start());
  let rejectAnalysis!: (error: Error) => void;
  mocks.command.mockImplementation(async (path: string, body: { action: string }) => {
    if (body.action === 'analyze')
      return new Promise((_, reject) => {
        rejectAnalysis = reject;
      });
    return { meeting: record(path.split('/')[4]!) };
  });
  let analysis!: Promise<void>;
  act(() => {
    analysis = result.current.analyze().catch(() => undefined);
  });
  await waitFor(() => expect(rejectAnalysis).toBeTypeOf('function'));
  rerender({ session: 'B', account: 'owner' });
  await waitFor(() => expect(result.current.record?.sessionId).toBe('B'));
  await act(async () => {
    rejectAnalysis(new Error('A 的旧整理失败'));
    await analysis;
  });
  expect(result.current.error).toBe('');
  expect(result.current.analysisError).toBe('');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('starts analysis on the first saved transcript, keeps capture alive through failure, and retries once', async () => {
  let saved = record('A');
  let revision = 0;
  let rejectTask!: (cause: Error) => void;
  mocks.query.mockImplementation(async () => ({ meeting: structuredClone(saved) }));
  mocks.command.mockImplementation(async (_path, body) => {
    if (body.action === 'start') saved.status = 'recording';
    if (body.action === 'append')
      saved.sources.push({ position: body.position, text: body.text, elapsedMs: body.elapsedMs });
    if (body.action === 'analyze')
      return new Promise((_, reject) => {
        rejectTask = reject;
      });
    saved.updatedAt = new Date(Date.now() + ++revision).toISOString();
    return { meeting: structuredClone(saved) };
  });
  const { result } = hook();
  await waitFor(() => expect(result.current.record).not.toBeNull());
  act(() => result.current.setAnalysisModel('selected-model'));
  vi.useFakeTimers();
  await act(() => result.current.start());
  await act(async () => mocks.captures[0]!.handlers.onStable?.('第一段讨论', 1000));
  expect(rejectTask).toBeTypeOf('function'); // No 15-second timer advance.
  expect(result.current.analysisBusy).toBe(true);
  await act(async () => {
    rejectTask(new Error('模型暂不可用'));
  });
  expect(result.current.analysisError).toBe('模型暂不可用');
  expect(result.current.recording).toBe(true);
  await act(async () => mocks.captures[0]!.handlers.onStable?.('失败后仍在录音', 2000));
  await act(() => vi.advanceTimersByTimeAsync(65000));
  expect(result.current.elapsed).toBeGreaterThanOrEqual(65000);
  expect(result.current.recording).toBe(true);
  expect(mocks.command.mock.calls.filter(([, body]) => body.action === 'analyze')).toHaveLength(1);
  let resolveRetry!: (value: { meeting: SessionMeeting }) => void;
  mocks.command.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveRetry = resolve;
      })
  );
  let retry!: Promise<void>;
  act(() => {
    retry = result.current.analyze(true);
    expect(result.current.analyze(true)).toBe(retry);
  });
  await act(() => vi.advanceTimersByTimeAsync(0));
  await act(async () => {
    saved = {
      ...saved,
      analysis: 'running',
      task: { modelId: 'selected-model', submissionToken: 'token', inputId: 'input' },
      updatedAt: new Date(Date.now()).toISOString()
    };
    resolveRetry({ meeting: saved });
    await retry;
  });
  expect(result.current.analysisError).toBe('');
  expect(result.current.record?.sources).toHaveLength(2);
  expect(result.current.recording).toBe(true);
});

it('keeps a failed finish pending and prevents a new capture until its receipt is saved', async () => {
  const { result } = hook();
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  await act(() => result.current.start());
  mocks.command.mockImplementationOnce(async () => {
    throw new Error('state receipt unavailable');
  });
  await act(() => result.current.stop('paused'));
  expect(result.current.pendingState).toBe(true);
  expect(result.current.busy).toBe(false);
  const captures = mocks.captures.length;
  await act(() => result.current.start());
  expect(mocks.captures).toHaveLength(captures);
  expect(result.current.error).toContain('请先重试保存');
  await act(() => result.current.retry());
  expect(result.current.pendingState).toBe(false);
  await act(() => result.current.start());
  expect(mocks.captures).toHaveLength(captures + 1);
  expect(result.current.recording).toBe(true);
});

it('serializes recovery clicks and restores controls after a failed retry', async () => {
  const { result } = hook();
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  await act(() => result.current.start());
  mocks.command.mockRejectedValueOnce(new Error('state offline'));
  await act(() => result.current.stop('paused'));
  let rejectRetry!: (error: Error) => void;
  mocks.command.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectRetry = reject;
      })
  );
  let retry!: Promise<void>;
  act(() => {
    retry = result.current.retry();
  });
  await waitFor(() => expect(rejectRetry).toBeTypeOf('function'));
  expect(result.current.busy).toBe(true);
  const calls = mocks.command.mock.calls.length;
  await act(() => result.current.retry());
  expect(mocks.command).toHaveBeenCalledTimes(calls);
  await act(async () => {
    rejectRetry(new Error('still offline'));
    await retry;
  });
  expect(result.current.busy).toBe(false);
  expect(result.current.pendingState).toBe(true);
  await act(() => result.current.retry());
  expect(result.current.pendingState).toBe(false);
  expect(result.current.error).toBe('');
});

it('cannot end a recording owned by another window', async () => {
  const { result } = hook();
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  mocks.lock.mockRejectedValueOnce(new Error('此会议正在另一个窗口录音或恢复。'));
  const calls = mocks.command.mock.calls.length;
  await act(() => result.current.stop('ended'));
  expect(mocks.command).toHaveBeenCalledTimes(calls);
  expect(result.current.error).toContain('另一个窗口');
  expect(result.current.busy).toBe(false);
});

function desktopAudio() {
  vi.stubGlobal('keecoHost', {
    version: 1,
    getStatus: async () => ({ capabilities: { systemAudioCapture: true } }),
    onStatus: () => () => {}
  });
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getDisplayMedia: vi.fn() }
  });
}

it('requests system audio within the click before server work and launches before recording', async () => {
  desktopAudio();
  const prepared = { dispose: vi.fn(), tracks: [] };
  mocks.acquire.mockResolvedValue(prepared);
  const { result, unmount } = hook();
  await waitFor(() => expect(result.current.audioSource).toBe('system-and-microphone'));
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  mocks.command.mockClear();
  const launch = vi.fn(async () => {
    expect(mocks.command).toHaveBeenCalledWith(
      '/api/v1/sessions/A/meeting',
      { action: 'start' },
      expect.objectContaining({ query: expect.any(Object) })
    );
    expect(mocks.start).not.toHaveBeenCalled();
  });
  await act(async () => {
    const starting = result.current.start({ beforeCapture: launch });
    expect(mocks.acquire).toHaveBeenCalledOnce();
    expect(mocks.command).not.toHaveBeenCalled();
    await starting;
  });
  expect(launch).toHaveBeenCalledOnce();
  expect(result.current.recording).toBe(true);
  unmount();
});

it('releases prepared audio and interrupts the server capture if meeting launch fails', async () => {
  desktopAudio();
  const dispose = vi.fn();
  mocks.acquire.mockResolvedValue({ dispose, tracks: [] });
  const { result, unmount } = hook();
  await waitFor(() => expect(result.current.audioSource).toBe('system-and-microphone'));
  await act(() =>
    result.current.start({
      beforeCapture: async () => {
        throw new Error('入会失败');
      }
    })
  );
  expect(mocks.start).not.toHaveBeenCalled();
  expect(dispose).toHaveBeenCalledOnce();
  expect(result.current.startError).toBe('入会失败');
  expect(mocks.command).toHaveBeenCalledWith(
    '/api/v1/sessions/A/meeting',
    expect.objectContaining({ action: 'state', status: 'interrupted' }),
    expect.objectContaining({ query: expect.any(Object) })
  );
  unmount();
});

it('cancels pending system audio acquisition when the session leaves', async () => {
  desktopAudio();
  let grant!: (value: { dispose: ReturnType<typeof vi.fn> }) => void;
  let signal!: AbortSignal;
  mocks.acquire.mockImplementation((value: AbortSignal) => {
    signal = value;
    return new Promise((resolve) => {
      grant = resolve;
    });
  });
  const { result, unmount } = hook();
  await waitFor(() => expect(result.current.audioSource).toBe('system-and-microphone'));
  let pending!: Promise<void>;
  act(() => {
    pending = result.current.start();
  });
  expect(signal.aborted).toBe(false);
  unmount();
  expect(signal.aborted).toBe(true);
  const dispose = vi.fn();
  await act(async () => {
    grant({ dispose });
    await pending;
  });
  expect(dispose).toHaveBeenCalledOnce();
  expect(mocks.start).not.toHaveBeenCalled();
});

it('adopts audio from the explicit agenda click without requesting display capture again', async () => {
  const { result } = hook();
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  const preparedAudio = { dispose: vi.fn(), tracks: [{ readyState: 'live' }] };
  await act(() =>
    result.current.start({
      preparedAudio: preparedAudio as never,
      audioSource: 'system-and-microphone'
    })
  );
  expect(mocks.acquire).not.toHaveBeenCalled();
  expect(result.current.recording).toBe(true);
  expect(result.current.audioSource).toBe('system-and-microphone');
  expect(preparedAudio.dispose).not.toHaveBeenCalled();
});

it('disposes transferred audio when the pre-capture authorization check fails', async () => {
  const { result } = hook();
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  const preparedAudio = { dispose: vi.fn(), tracks: [{ readyState: 'live' }] };
  await act(() =>
    result.current.start({
      preparedAudio: preparedAudio as never,
      audioSource: 'system-and-microphone',
      beforeCapture: async () => {
        throw new Error('来源已停用');
      }
    })
  );
  expect(preparedAudio.dispose).toHaveBeenCalledOnce();
  expect(mocks.start).not.toHaveBeenCalled();
  expect(result.current.recording).toBe(false);
  expect(result.current.startError).toBe('来源已停用');
});

it('recovers a stale server recording under the audio lock before starting a new capture', async () => {
  mocks.query.mockResolvedValue({ meeting: { ...record('A'), status: 'recording' } });
  const { result } = hook();
  await waitFor(() => expect(result.current.record?.status).toBe('recording'));
  await act(() => result.current.start());
  expect(mocks.command.mock.calls.map(([, body]) => body.action)).toEqual(['state', 'start']);
  expect(mocks.command.mock.calls[0]?.[1]).toMatchObject({
    captureId: 'capture-A',
    status: 'interrupted'
  });
  expect(result.current.recording).toBe(true);
});

it('does not recover a stale-looking capture while another window holds its lock', async () => {
  mocks.query.mockResolvedValue({ meeting: { ...record('A'), status: 'recording' } });
  mocks.lock.mockRejectedValueOnce(new Error('此会议正在另一个窗口录音或恢复。'));
  const { result } = hook();
  await waitFor(() => expect(result.current.record).not.toBeNull());
  await act(() => result.current.start());
  expect(mocks.command).not.toHaveBeenCalled();
  expect(result.current.startError).toContain('另一个窗口');
});

it('retries an initially failed meeting read and clears only its read error', async () => {
  mocks.query.mockRejectedValueOnce(new Error('offline'));
  const { result } = hook();
  await waitFor(() => expect(result.current.error).toBe('offline'));
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'), { timeout: 2500 });
  expect(result.current.error).toBe('');
});

it('keeps the original owner recording and writing to A while the page switches to B and returns', async () => {
  const { result, rerender, unmount } = renderHook(
    ({ session }) => useResidentMeeting(session, 'owner', true),
    {
      initialProps: { session: 'A' },
      wrapper: ({ children }) => <MeetingRuntimeProvider>{children}</MeetingRuntimeProvider>
    }
  );
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  await act(() => result.current.start());
  const capture = mocks.captures[0]!;
  rerender({ session: 'B' });
  await waitFor(() => expect(result.current.record?.sessionId).toBe('B'));
  expect(capture.dispose).not.toHaveBeenCalled();
  expect(result.current.recording).toBe(false);
  await act(async () => capture.handlers.onStable?.('后台会议的原文', 5000));
  expect(mocks.command).toHaveBeenCalledWith(
    '/api/v1/sessions/A/meeting',
    expect.objectContaining({ text: '后台会议的原文' }),
    expect.objectContaining({ query: expect.any(Object) })
  );
  rerender({ session: 'A' });
  await waitFor(() => expect(result.current.recording).toBe(true));
  expect(mocks.captures).toHaveLength(1);
  expect(result.current.background).toBe(true);
  unmount();
  await waitFor(() => expect(capture.dispose).toHaveBeenCalledOnce());
});

it('keeps capture when its page leaves entirely, and releases the owner after background pause saves', async () => {
  const { result, rerender } = renderHook(
    ({ session }) => useResidentMeeting(session, 'owner', true),
    {
      initialProps: { session: 'A' as string | undefined },
      wrapper: ({ children }) => <MeetingRuntimeProvider>{children}</MeetingRuntimeProvider>
    }
  );
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  await act(() => result.current.start());
  const owner = result.current;
  const capture = mocks.captures[0]!;
  rerender({ session: undefined });
  expect(capture.dispose).not.toHaveBeenCalled();
  await act(() => owner.stop('paused'));
  await waitFor(() => expect(capture.dispose).toHaveBeenCalledOnce());
  const count = mocks.command.mock.calls.length;
  await act(async () => capture.handlers.onStable?.('旧采集的迟到文字', 5000));
  expect(mocks.command).toHaveBeenCalledTimes(count);
});

it.each(['system-and-microphone', 'microphone'] as const)(
  'cancels pending %s permission without allocating a capture and permits another start',
  async (source) => {
    desktopAudio();
    mocks.acquire.mockImplementationOnce(
      (signal: AbortSignal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('录音启动已取消')), {
            once: true
          });
        })
    );
    const { result, unmount } = hook();
    await waitFor(() => expect(result.current.audioSource).toBe('system-and-microphone'));
    act(() => result.current.setAudioSource(source));
    await waitFor(() => expect(result.current.record).not.toBeNull());
    mocks.command.mockClear();
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.start();
    });
    await waitFor(() => expect(result.current.awaitingAudioPermission).toBe(true));
    await act(async () => {
      result.current.cancelAudioRequest();
      await pending;
    });
    expect(result.current.busy).toBe(false);
    expect(result.current.startError).toBe('');
    expect(mocks.command).not.toHaveBeenCalled();
    mocks.acquire.mockResolvedValueOnce({ dispose: vi.fn(), tracks: [] });
    await act(() => result.current.start());
    expect(result.current.recording).toBe(true);
    unmount();
  }
);

it('remembers new-meeting defaults after remount and preserves session and account boundaries', async () => {
  desktopAudio();
  localStorage.setItem('keeco.meeting.audio-source.owner.B', 'system-and-microphone');
  localStorage.setItem('keeco.meeting.speech.owner.B', 'existing-model');
  const first = hook();
  await waitFor(() => expect(first.result.current.audioSource).toBe('system-and-microphone'));
  act(() => {
    first.result.current.setAudioSource('microphone');
    first.result.current.setTranscriptionModel('preferred-model');
  });
  first.unmount();
  const second = hook();
  await waitFor(() => expect(second.result.current.systemAudioAvailable).toBe(true));
  expect(second.result.current.audioSource).toBe('microphone');
  expect(second.result.current.transcriptionModel).toBe('preferred-model');
  second.rerender({ session: 'new-meeting', account: 'owner' });
  expect(second.result.current.audioSource).toBe('microphone');
  expect(second.result.current.transcriptionModel).toBe('preferred-model');
  mocks.speechModels.mockResolvedValue([{ modelId: 'preferred-model', name: 'Preferred' }]);
  await waitFor(() => expect(second.result.current.record?.sessionId).toBe('new-meeting'));
  await act(() => second.result.current.start());
  expect(second.result.current.recording).toBe(true);
  expect(mocks.captures.at(-1)?.modelId).toBe('preferred-model');
  await act(() => second.result.current.stop('paused'));
  second.rerender({ session: 'B', account: 'owner' });
  await waitFor(() => expect(second.result.current.audioSource).toBe('system-and-microphone'));
  expect(second.result.current.transcriptionModel).toBe('existing-model');
  second.rerender({ session: 'A', account: 'another-owner' });
  expect(second.result.current.audioSource).toBe('system-and-microphone');
  expect(second.result.current.transcriptionModel).toBe('');
  second.unmount();
});

it('keeps a failed preference choice usable, reports failure and saves on retry', async () => {
  localStorage.setItem('keeco.meeting.audio-default.owner', 'system-and-microphone');
  const { result, unmount } = hook();
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('quota');
  });
  act(() => result.current.setTranscriptionModel('preferred-model'));
  expect(result.current.transcriptionModel).toBe('preferred-model');
  expect(result.current.settingsError).toContain('未能完整保存');
  write.mockRestore();
  act(() => result.current.retrySettings());
  expect(result.current.settingsError).toBe('');
  expect(localStorage.getItem('keeco.meeting.speech-default.owner')).toBe('preferred-model');
  expect(localStorage.getItem('keeco.meeting.audio-default.owner')).toBe('system-and-microphone');
  // Choosing the personal speech configuration (empty value) is also persistent.
  act(() => result.current.setTranscriptionModel(''));
  expect(localStorage.getItem('keeco.meeting.speech.owner.A')).toBeNull();
  expect(localStorage.getItem('keeco.meeting.speech-default.owner')).toBe('');
  unmount();
});

it('loads the catalog for a resident meeting whose visible pane is owned by the session', async () => {
  mocks.speechModels.mockResolvedValue([{ modelId: 'preferred-model', name: 'Preferred' }]);
  localStorage.setItem('keeco.meeting.speech-default.owner', 'preferred-model');
  const { result, unmount } = renderHook(() => useUnifiedMeeting('A', 'owner', false));
  await waitFor(() => expect(result.current.speechModels).toHaveLength(1));
  expect(result.current.open).toBe(false);
  expect(result.current.transcriptionModel).toBe('preferred-model');
  expect(result.current.speechModels[0]?.modelId).toBe(result.current.transcriptionModel);
  unmount();
});

it('stops the device before denied state publication and retains an explicit retry', async () => {
  const { result } = hook();
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  await act(() => result.current.start());
  mocks.command.mockImplementationOnce(async () => {
    expect(mocks.stopped).toBe(true);
    throw new Error('会议权限已停用');
  });
  await act(() => result.current.stop('ended'));
  expect(result.current.recording).toBe(false);
  expect(result.current.pendingState).toBe(true);
  expect(result.current.error).toContain('会议权限已停用');
  await act(() => result.current.retry());
  expect(result.current.pendingState).toBe(false);
});
it('keeps the legacy whole-recording upload tied to its saved capture when permission fails after stop', async () => {
  const { result } = hook();
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  await act(() => result.current.start());
  mocks.audioBlob = new Blob(['retained recording'], { type: 'audio/webm' });
  mocks.upload.mockRejectedValueOnce(new Error('录音保存权限已停用'));
  await act(() => result.current.stop('ended'));
  expect(result.current.recording).toBe(false);
  expect(result.current.pendingAudio).toBe(mocks.audioBlob);
  expect(localStorage.getItem('keeco.meeting.pending.owner.A.audioCapture')).toBe('capture-A');
  expect(mocks.upload).toHaveBeenCalledWith(expect.any(File), 'A', 'capture-A');
  await act(() => result.current.retry());
  expect(mocks.upload).toHaveBeenCalledTimes(2);
  expect(mocks.upload.mock.calls[1]?.slice(1)).toEqual(['A', 'capture-A']);
  expect(result.current.pendingAudio).toBeNull();
  expect(localStorage.getItem('keeco.meeting.pending.owner.A.audioCapture')).toBeNull();
});

it('shares changes from voice settings and retains the active recording’s bound model', async () => {
  const { result, unmount } = hook();
  const key = speechModelPreferenceKey('owner');
  await waitFor(() => expect(result.current.record?.sessionId).toBe('A'));
  act(() => saveSpeechModel(key, 'first-model'));
  expect(result.current.transcriptionModel).toBe('first-model');
  await act(() => result.current.start());
  expect(mocks.captures.at(-1)?.modelId).toBe('first-model');
  act(() => saveSpeechModel(key, 'next-model'));
  expect(result.current.transcriptionModel).toBe('first-model');
  await act(() => result.current.stop('paused'));
  expect(result.current.transcriptionModel).toBe('next-model');
  act(() => result.current.setTranscriptionModel('from-meeting'));
  expect(localStorage.getItem(key)).toBe('from-meeting');
  unmount();
});
