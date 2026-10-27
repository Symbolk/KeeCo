import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptyMeetingDraft, type SessionMeeting } from '@keeco/contracts';
import type { MeetingTranscriptionHandlers } from '../../../../packages/plugins/src/builtin/meeting/client/transcription';

const mocks = vi.hoisted(() => ({
  acquire: vi.fn(),
  command: vi.fn(),
  query: vi.fn(),
  start: vi.fn(),
  release: vi.fn(),
  lock: vi.fn(),
  captures: [] as Array<{
    handlers: MeetingTranscriptionHandlers;
    dispose: ReturnType<typeof vi.fn>;
  }>
}));
vi.mock('@keeco/components/advanced', () => ({ acquireMeetingAudio: mocks.acquire }));
vi.mock('@keeco/shared/api', () => ({
  apiCommand: mocks.command,
  apiQuery: mocks.query,
  uploadAgentAttachment: vi.fn()
}));
vi.mock('@keeco/shared/api/asrStream', () => ({
  fetchAsrPreference: async () => ({ mode: 'stream', configured: true }),
  fetchSpeechModels: async () => []
}));
vi.mock('../../../../packages/plugins/src/builtin/meeting/client/useSpeechConfiguration', () => ({
  useSpeechConfiguration: () => 'configured'
}));
vi.mock('../../../../packages/plugins/src/builtin/meeting/client/runtime', () => ({
  getMeetingUIRuntime: async () => ({
    registry: { resolve: () => ({ assertActive() {}, acquire: () => () => {} }) }
  })
}));
vi.mock('../../../../packages/plugins/src/builtin/meeting/client/audioJournal', () => ({
  openMeetingAudioStore: async () => ({}),
  lockMeetingAudio: () => mocks.lock(),
  MeetingAudioJournal: class {
    pending = async () => [];
    pendingCount = async () => 0;
    drain = async () => {};
    checkpoint = async () => {};
  }
}));
vi.mock('../../../../packages/plugins/src/builtin/meeting/client/transcription', () => ({
  MeetingTranscriptionController: class {
    get snapshot() {
      return { startedAt: Date.now() };
    }
    dispose = vi.fn(async () => {});
    constructor(readonly handlers: MeetingTranscriptionHandlers) {
      mocks.captures.push(this);
    }
    start = () => mocks.start();
    stop = async () => ({
      audioBlob: null,
      audioLimitExceeded: false,
      remainingText: '',
      elapsedMs: 1000,
      charCount: 0
    });
  }
}));
import { useUnifiedMeeting } from '../../../../packages/plugins/src/builtin/meeting/client/useUnifiedMeeting';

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
      expect.objectContaining({ action: 'append', text: 'B 的原文' })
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
    expect(mocks.command).toHaveBeenCalledWith('/api/v1/sessions/A/meeting', { action: 'start' });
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
    expect.objectContaining({ action: 'state', status: 'interrupted' })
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
