import { acquireMeetingAudio, type SpeechAudioSource } from '@keeco/components/advanced';
import { readHostBridge, type HostStatusSnapshot } from '@keeco/shared/host/hostBridge';
import { getMeetingUIRuntime } from './runtime';
import type { MeetingUIBinding } from './registry';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SessionMeeting, MeetingSource, MeetingCaptureIssue } from '@keeco/contracts';
import { apiCommand, apiQuery, uploadAgentAttachment } from '@keeco/shared/api';
import {
  fetchAsrPreference,
  fetchSpeechModels,
  type SpeechModelChoice
} from '@keeco/shared/api/asrStream';
import { MeetingTranscriptionController, type MeetingRecordingResult } from './transcription';
import { MeetingAudioJournal, openMeetingAudioStore, lockMeetingAudio } from './audioJournal';
import { useSpeechConfiguration } from './useSpeechConfiguration';

export function useUnifiedMeeting(
  sessionId: string | undefined,
  accountId: string | undefined,
  initiallyOpen: boolean,
  pane?: { open: boolean; setOpen: (open: boolean) => void }
) {
  const pluginBinding = useRef<MeetingUIBinding | undefined>(undefined);
  const releaseCapture = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    let stopped = false;
    pluginBinding.current = undefined;
    let release: (() => void) | undefined;
    void getMeetingUIRuntime()
      .then((runtime) => {
        if (!stopped && current()) {
          pluginBinding.current = runtime.registry.resolve();
          const close = releaseCapture.current;
          release = pluginBinding.current.acquire(() => (current() ? close() : Promise.resolve()));
        }
      })
      .catch(() => {
        /* start() reports plugin unavailability; ordinary chat remains usable. */
      });
    return () => {
      stopped = true;
      release?.();
    };
  }, [sessionId, accountId]);
  const [record, setRecord] = useState<SessionMeeting | null>(null);
  const [localOpen, setOpenState] = useState(initiallyOpen);
  const open = pane?.open ?? localOpen;
  const speechConfiguration = useSpeechConfiguration(accountId, open || !!record);
  const paneRef = useRef(pane);
  paneRef.current = pane;
  const savedPaneScope = useRef<string | undefined>(undefined);
  const [speechModels, setSpeechModels] = useState<SpeechModelChoice[]>([]);
  const [transcriptionModel, setTranscriptionModelState] = useState('');
  const speechKey = `keeco.meeting.speech.${accountId}.${sessionId}`;
  const [speechModelsError, setSpeechModelsError] = useState('');
  useEffect(() => {
    try {
      setTranscriptionModelState(localStorage.getItem(speechKey) ?? '');
    } catch {
      setTranscriptionModelState('');
    }
  }, [speechKey]);
  const [busy, setBusy] = useState(false);
  const [researchBusy, setResearchBusy] = useState(false);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [analysisError, setAnalysisError] = useState('');
  const analysisRequest = useRef<{ owner: object; promise: Promise<void> } | null>(null);
  const [researchError, setResearchError] = useState('');
  const researchPending = useRef(false);
  const [starting, setStarting] = useState(false);
  const [recording, setRecording] = useState(false);
  const [systemAudioAvailable, setSystemAudioAvailable] = useState(false);
  const [audioSource, setAudioSourceState] = useState<'microphone' | 'system-and-microphone'>(
    'microphone'
  );
  const audioChoice = useRef(false);
  const preparingAudio = useRef<{ owner: object; abort: AbortController } | null>(null);
  useEffect(() => {
    const host = readHostBridge();
    if (!host) return;
    let stopped = false;
    const update = (status: HostStatusSnapshot) => {
      if (stopped) return;
      const available =
        status.capabilities.systemAudioCapture === true &&
        typeof navigator.mediaDevices?.getDisplayMedia === 'function';
      setSystemAudioAvailable(available);
      if (!audioChoice.current && !working.current && !live.current)
        setAudioSourceState(available ? 'system-and-microphone' : 'microphone');
    };
    void host
      .getStatus()
      .then(update)
      .catch(() => undefined);
    const unsubscribe = host.onStatus(update);
    return () => {
      stopped = true;
      unsubscribe();
    };
  }, []);
  const setAudioSource = (value: 'microphone' | 'system-and-microphone') => {
    if (
      working.current ||
      live.current ||
      (value === 'system-and-microphone' && !systemAudioAvailable)
    )
      return;
    audioChoice.current = true;
    setAudioSourceState(value);
  };
  const refreshSpeechModels = async () => {
    try {
      const models = await fetchSpeechModels();
      if (!current()) return [];
      setSpeechModels(models);
      setSpeechModelsError('');
      return models;
    } catch {
      if (current()) setSpeechModelsError('暂时无法读取转写模型，可继续使用已保存的个人配置。');
      return [];
    }
  };
  useEffect(() => {
    let stopped = false;
    if (accountId && open)
      void fetchSpeechModels()
        .then((models) => {
          if (!stopped) {
            setSpeechModels(models);
            setSpeechModelsError('');
          }
        })
        .catch(() => {
          if (!stopped) setSpeechModelsError('暂时无法读取转写模型，可继续使用已保存的个人配置。');
        });
    return () => {
      stopped = true;
    };
  }, [accountId, open]);
  useEffect(() => {
    setSpeechModels([]);
  }, [accountId]);
  const setTranscriptionModel = (value: string) => {
    if (recording || busy || working.current || live.current) return;
    setTranscriptionModelState(value);
    try {
      localStorage.setItem(speechKey, value);
    } catch {
      /* UI selection only. */
    }
  };
  const [interim, setInterim] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [startError, setStartError] = useState('');
  const [pendingAudio, setPendingAudio] = useState<Blob | null>(null);
  const pendingAudioId = useRef<string | null>(null);
  const journal = useRef<Promise<MeetingAudioJournal> | null>(null);
  const audioLease = useRef<{ scope: string; owner: object; release: () => void } | null>(null);
  const [audioPending, setAudioPending] = useState(0);
  const [audioError, setAudioError] = useState('');
  const ref = useRef(record);
  ref.current = record;
  const model = useRef<string | undefined>(undefined);
  const [analysisModel, setAnalysisModelState] = useState<string | undefined>(undefined);
  const setAnalysisModel = useCallback((id: string | undefined) => {
    model.current = id;
    setAnalysisModelState(id);
  }, []);
  const capture = useRef<MeetingTranscriptionController | undefined>(undefined);
  const activeCaptureId = useRef<string | undefined>(undefined);
  const pending = useRef<MeetingSource[]>([]);
  const pendingFinish = useRef<{
    captureId?: string;
    status: 'paused' | 'ended' | 'interrupted';
    durationMs: number;
    interruption?: MeetingCaptureIssue;
  } | null>(null);
  const offset = useRef(0);
  const started = useRef(0);
  const working = useRef(false);
  const live = useRef(false);
  // Object identity distinguishes A -> B -> A and is a UI lifetime, not an entity ID.
  const operation = useMemo(() => ({}), [accountId, sessionId]);
  const epoch = useRef<object | null>(operation);
  epoch.current = operation;
  const path = `/api/v1/sessions/${sessionId}/meeting`;
  const paneKey = `keeco.meeting.pane.${accountId}.${sessionId}`;
  const setOpen = (value: boolean) => {
    setOpenState(value);
    paneRef.current?.setOpen(value);
    try {
      localStorage.setItem(paneKey, value ? 'open' : 'closed');
    } catch {
      /* UI preference only. */
    }
  };
  // Workspace selection owns visibility; capture remains owned by this session hook.
  useEffect(() => {
    if (savedPaneScope.current !== paneKey) {
      savedPaneScope.current = paneKey;
      return;
    }
    if (!pane || !sessionId || !accountId) return;
    try {
      localStorage.setItem(paneKey, open ? 'open' : 'closed');
    } catch {
      /* UI preference only. */
    }
  }, [open, paneKey, sessionId, accountId]);
  const cacheKey = `keeco.meeting.pending.${accountId}.${sessionId}`;
  const current = () => epoch.current === operation;
  const audioScope = JSON.stringify([accountId, sessionId]);
  const releaseAudio = () => {
    if (audioLease.current?.owner === operation) {
      audioLease.current.release();
      audioLease.current = null;
    }
  };
  async function audioStatus(owner: MeetingAudioJournal) {
    const count = await owner.pendingCount();
    if (current()) setAudioPending(count);
  }
  async function drainAudio(recover = false) {
    const owner = await journal.current;
    if (!owner || !current()) return;
    let release: (() => void) | undefined;
    try {
      if (recover && !audioLease.current) release = await lockMeetingAudio(audioScope);
      await owner.drain(recover);
      if (current()) setAudioError('');
    } catch (cause) {
      if (current()) setAudioError(cause instanceof Error ? cause.message : '录音待保存');
      throw cause;
    } finally {
      release?.();
      await audioStatus(owner);
    }
  }
  const accept = (value: SessionMeeting | null) => {
    if (current() && (!value || !ref.current || value.updatedAt >= ref.current.updatedAt)) {
      ref.current = value;
      setRecord(value);
    }
  };
  const command = async (body: unknown) => {
    if (!current()) throw new Error('会议上下文已变化，请返回原会议重试。');
    const result = await apiCommand<{ meeting: SessionMeeting }>(path, body);
    if (!current()) throw new Error('会议上下文已变化，请返回原会议重试。');
    accept(result.meeting);
    return result.meeting;
  };
  const chain = useRef<Promise<void>>(Promise.resolve());
  async function flush() {
    const run = chain.current
      .catch(() => undefined)
      .then(async () => {
        while (pending.current.length && current()) {
          const source = pending.current[0]!;
          await command({ action: 'append', ...source });
          if (!current()) return;
          pending.current.shift();
          localStorage.setItem(cacheKey, JSON.stringify(pending.current));
        }
      });
    chain.current = run;
    await run;
  }
  function analyze(refresh = false): Promise<void> {
    if (!current() || !sessionId) return Promise.resolve();
    if (analysisRequest.current?.owner === operation) return analysisRequest.current.promise;
    const modelId = model.current;
    const promise = Promise.resolve().then(async () => {
      if (!current()) return;
      setAnalysisBusy(true);
      try {
        if (!modelId) throw new Error('请先在输入框选择整理模型。');
        await flush();
        if (!current()) return;
        await command({ action: 'analyze', modelId, ...(refresh ? { refresh: true } : {}) });
        if (current()) setAnalysisError('');
      } catch (cause) {
        if (current())
          setAnalysisError(cause instanceof Error ? cause.message : '整理失败，请重试');
        throw cause;
      } finally {
        if (current()) {
          analysisRequest.current = null;
          setAnalysisBusy(false);
        }
      }
    });
    analysisRequest.current = { owner: operation, promise };
    return promise;
  }
  async function setResearch(enabled: boolean) {
    if (!current() || researchPending.current || !ref.current) return;
    researchPending.current = true;
    setResearchBusy(true);
    try {
      await command({
        action: 'research',
        enabled,
        ...(model.current ? { modelId: model.current } : {})
      });
      if (current()) setResearchError('');
    } catch (cause) {
      if (current())
        setResearchError(cause instanceof Error ? cause.message : '考拉跟进设置未保存，请重试。');
    } finally {
      if (current()) {
        researchPending.current = false;
        setResearchBusy(false);
      }
    }
  }
  const actions = useRef({ analyze, flush });
  actions.current = { analyze, flush };
  useEffect(() => {
    // The first durable transcript starts one ordinary task immediately. Later
    // transcript is consumed by that task; failures require an explicit retry.
    if (
      record &&
      record.sessionId === sessionId &&
      record.sources.length > 0 &&
      record.analysis === 'idle' &&
      !record.task &&
      analysisModel &&
      !analysisBusy &&
      !analysisError
    )
      void actions.current.analyze().catch(() => undefined);
  }, [record, sessionId, analysisModel, analysisBusy, analysisError]);
  useEffect(() => {
    epoch.current = operation;
    analysisRequest.current = null;
    setAnalysisBusy(false);
    setAnalysisError('');
    setRecord(null);
    researchPending.current = false;
    setResearchBusy(false);
    setResearchError('');
    setStartError('');
    ref.current = null;
    try {
      const saved = localStorage.getItem(paneKey);
      const restore = saved ? saved === 'open' : initiallyOpen;
      setOpenState(restore);
      if (restore && sessionId && accountId) paneRef.current?.setOpen(true);
    } catch {
      setOpenState(initiallyOpen);
      if (initiallyOpen && sessionId && accountId) paneRef.current?.setOpen(true);
    }
    setError('');
    pending.current = [];
    pendingFinish.current = null;
    working.current = false;
    live.current = false;
    capture.current = undefined;
    activeCaptureId.current = undefined;
    chain.current = Promise.resolve();
    setBusy(false);
    setStarting(false);
    setRecording(false);
    setPendingAudio(null);
    pendingAudioId.current = null;
    setAudioPending(0);
    setAudioError('');
    setInterim('');
    if (!sessionId || !accountId)
      return () => {
        if (current()) epoch.current = null;
      };
    const ready = openMeetingAudioStore().then(
      (store) =>
        new MeetingAudioJournal(audioScope, store, {
          upload: async (blob) => {
            if (!current()) throw new Error('请回到原会议继续保存录音。');
            return (
              await uploadAgentAttachment(new File([blob], '会议录音.webm', { type: blob.type }))
            ).id;
          },
          bind: async (row) => {
            if (!current()) throw new Error('请回到原会议继续保存录音。');
            await command({
              action: 'audio',
              id: row.attachmentId,
              segment: {
                captureId: row.captureId,
                sequence: row.sequence,
                startMs: row.startMs,
                endMs: row.endMs,
                complete: row.complete
              }
            });
          }
        })
    );
    journal.current = ready;
    void ready.then(audioStatus).catch(() => {
      /* Start/retry reports storage unavailability. */
    });
    let stopped = false;
    async function read() {
      try {
        const value = await apiQuery<{ meeting: SessionMeeting | null }>(path);
        if (stopped || !current()) return;
        accept(value.meeting);
        if (!live.current) setElapsed(value.meeting?.durationMs ?? 0);
      } catch (cause) {
        if (!stopped) setError(cause instanceof Error ? cause.message : '读取会议失败');
      }
    }
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(cacheKey) ?? '[]');
      if (
        Array.isArray(stored) &&
        stored.every(
          (x) =>
            Number.isInteger(x?.position) &&
            Number.isFinite(x?.elapsedMs) &&
            typeof x?.text === 'string'
        )
      )
        pending.current = stored;
    } catch {
      setError('待保存转写恢复失败，请检查本地存储。');
    }
    void read();
    const poll = window.setInterval(() => {
      if (ref.current || live.current) void read();
    }, 1500);
    return () => {
      stopped = true;
      if (current()) epoch.current = null;
      clearInterval(poll);
      if (preparingAudio.current?.owner === operation) preparingAudio.current.abort.abort();
      const owner = capture.current;
      const lease = audioLease.current?.owner === operation ? audioLease.current : null;
      if (lease) audioLease.current = null;
      void Promise.resolve(owner?.dispose()).finally(() => lease?.release());
      live.current = false;
    };
  }, [sessionId, accountId]);
  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(
      () => setElapsed(offset.current + Date.now() - started.current),
      500
    );
    return () => clearInterval(timer);
  }, [recording]);
  useEffect(() => {
    if (
      !recording &&
      !busy &&
      !pendingAudio &&
      !audioPending &&
      !audioError &&
      !pendingFinish.current &&
      !pending.current.length
    )
      return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [recording, busy, pendingAudio, audioPending, audioError, record]);
  async function saveAudio(blob: Blob) {
    if (!pendingAudioId.current) {
      const file = await uploadAgentAttachment(
        new File([blob], '会议录音.webm', { type: blob.type })
      );
      if (!current()) return;
      pendingAudioId.current = file.id;
    }
    await command({ action: 'audio', id: pendingAudioId.current });
    if (!current()) return;
    pendingAudioId.current = null;
    setPendingAudio(null);
  }
  async function finish(
    result: MeetingRecordingResult,
    status: 'paused' | 'ended' | 'interrupted'
  ) {
    if (!current()) return;
    live.current = false;
    setRecording(false);
    setBusy(true);
    setInterim('');
    const durationMs = Math.round(offset.current + result.elapsedMs);
    const state = {
      captureId: activeCaptureId.current,
      status,
      durationMs,
      ...(result.interruption && ref.current?.captureId
        ? {
            interruption: {
              captureId: ref.current.captureId,
              atMs: durationMs,
              reason: result.interruption
            }
          }
        : {})
    };
    pendingFinish.current = state;
    if (result.audioBlob) setPendingAudio(result.audioBlob);
    try {
      // Audio upload and transcript/state persistence can fail independently.
      const saved = await Promise.allSettled([
        drainAudio(true),
        (async () => {
          await flush();
          await command({ action: 'state', ...state });
          if (!current()) return;
          pendingFinish.current = null;
          if (result.audioBlob) await saveAudio(result.audioBlob);
        })()
      ]);
      const failure = saved.find((result) => result.status === 'rejected');
      if (!current()) return;
      if (failure?.status === 'rejected') throw failure.reason;
      if (result.audioLimitExceeded)
        setError('本段音频超过容量限制，转写已保存。请继续录制新片段。');
      if (ref.current?.sources.length) void analyze().catch(() => undefined);
    } catch (cause) {
      if (current()) setError(cause instanceof Error ? cause.message : '保存失败，请重试保存');
    } finally {
      releaseAudio();
      if (current()) {
        working.current = false;
        setBusy(false);
      }
    }
  }
  async function start(options?: {
    beforeCapture?: () => Promise<void>;
    preparedAudio?: SpeechAudioSource;
    audioSource?: 'microphone' | 'system-and-microphone';
  }) {
    if (!current() || !accountId || !sessionId || working.current || live.current || pendingAudio) {
      options?.preparedAudio?.dispose();
      return;
    }
    if (pendingFinish.current) {
      options?.preparedAudio?.dispose();
      setError('上一段录音尚未保存完成，请先重试保存。');
      return;
    }
    working.current = true;
    setBusy(true);
    setStarting(true);
    setError('');
    let ownedCapture: string | undefined;
    let owner: MeetingTranscriptionController | undefined;
    setStartError('');
    const abort = new AbortController();
    preparingAudio.current = { owner: operation, abort };
    let preparedAudio = options?.preparedAudio;
    if (preparedAudio) {
      const ownedAudio = preparedAudio;
      abort.signal.addEventListener('abort', () => ownedAudio.dispose(), { once: true });
    }
    const requestedSource = options?.audioSource ?? audioSource;
    if (options?.audioSource) {
      audioChoice.current = true;
      setAudioSourceState(requestedSource);
    }
    try {
      // Preserve transient user activation: request display audio before any await.
      if (requestedSource === 'system-and-microphone' && !preparedAudio) {
        if (!pluginBinding.current) throw new Error('会议插件尚未就绪，请稍后重试。');
        pluginBinding.current.assertActive();
        if (!systemAudioAvailable) throw new Error('当前客户端不支持系统声音录制');
        preparedAudio = await acquireMeetingAudio(abort.signal);
      }
      if (preparedAudio?.tracks.some((track) => track.readyState !== 'live'))
        throw new Error('音频设备已断开，请检查后重试');
      if (!current() || abort.signal.aborted) return;
      await getMeetingUIRuntime();
      const binding = pluginBinding.current;
      if (!binding) throw new Error('会议插件尚未就绪，请稍后重试。');
      binding.assertActive();
      if (!current()) return;
      if (transcriptionModel) {
        const choices = await refreshSpeechModels();
        if (!current()) return;
        if (!choices.some((item) => item.modelId === transcriptionModel))
          throw new Error('所选转写模型不可用或授权已失效，请重新选择。');
      } else {
        const preference = await fetchAsrPreference();
        if (preference.mode !== 'stream' || !preference.configured)
          throw new Error('请选择转写模型，或打开会议语音设置保存流式语音服务。');
      }
      const audioOwner = await journal.current;
      if (!audioOwner || !current()) throw new Error('录音恢复存储尚未就绪，请重试。');
      const release = await lockMeetingAudio(audioScope);
      if (!current()) {
        release();
        return;
      }
      audioLease.current = { scope: audioScope, owner: operation, release };
      await drainAudio(true);
      await flush();
      const value = await command({ action: 'start' });
      if (!current()) return;
      ownedCapture = value.captureId;
      activeCaptureId.current = value.captureId;
      binding.assertActive();
      offset.current = value.durationMs;
      if (!value.captureId) throw new Error('会议服务未返回录音标识，请更新服务后重试。');
      await options?.beforeCapture?.();
      if (!current()) return;
      if (abort.signal.aborted) throw new Error('录音启动已取消');
      binding.assertActive();
      const captureId = value.captureId;
      const audioOffset = value.durationMs;
      let position = value.sources.length;
      owner = new MeetingTranscriptionController(
        {
          onAudioCheckpoint: async (checkpoint) => {
            try {
              await audioOwner.checkpoint(captureId, audioOffset, checkpoint);
            } catch (cause) {
              if (current()) {
                setAudioError('录音本机保存失败，请重试保存，暂勿关闭页面。');
                setAudioPending((count) => Math.max(1, count));
              }
              throw cause;
            }
            if (current()) {
              await audioStatus(audioOwner);
              if (checkpoint.complete) void drainAudio().catch(() => undefined);
            }
          },
          onSnapshot: (snapshot) => {
            if (current()) setInterim(snapshot.interimText);
          },
          onFlush: () => undefined,
          onStable: (text, duration) => {
            if (!current()) return;
            pending.current.push({
              position: ++position,
              captureId,
              elapsedMs: Math.round(offset.current + duration),
              text
            });
            try {
              localStorage.setItem(cacheKey, JSON.stringify(pending.current));
            } catch {
              setError('本机缓存不可用，正在尝试直接保存转写。');
            }
            void flush().catch((cause) => {
              if (current()) setError(`转写待保存：${cause.message}`);
            });
          },
          onError: (message) => {
            if (current()) setError(message);
          },
          onInterrupted: (result) => {
            void finish(result, 'interrupted');
          }
        },
        transcriptionModel || undefined,
        preparedAudio
      );
      preparedAudio = undefined;
      capture.current = owner;
      await owner.start();
      if (!current()) {
        await owner.dispose();
        return;
      }
      binding.assertActive();
      started.current = owner.snapshot.startedAt ?? Date.now();
      live.current = true;
      setRecording(true);
    } catch (cause) {
      await owner?.dispose();
      releaseAudio();
      if (!current()) return;
      live.current = false;
      setRecording(false);
      setStartError(cause instanceof Error ? cause.message : '录音启动失败');
      if (
        ownedCapture &&
        ref.current?.captureId === ownedCapture &&
        ref.current.status === 'recording'
      )
        await command({
          action: 'state',
          captureId: ownedCapture,
          status: 'interrupted',
          durationMs: ref.current.durationMs
        }).catch(() => undefined);
    } finally {
      preparedAudio?.dispose();
      if (preparingAudio.current?.abort === abort) preparingAudio.current = null;
      if (current()) {
        setStarting(false);
        working.current = false;
        setBusy(false);
      }
    }
  }
  async function stop(status: 'paused' | 'ended') {
    if (!current() || working.current) return;
    working.current = true;
    setBusy(true);
    if (live.current && capture.current) await finish(await capture.current.stop(), status);
    else {
      let release: (() => void) | undefined;
      try {
        release = await lockMeetingAudio(audioScope);
        await flush();
        await command({
          action: 'state',
          captureId: ref.current?.captureId,
          status,
          durationMs: ref.current?.durationMs ?? 0
        });
        await analyze();
      } catch (cause) {
        if (current()) setError(cause instanceof Error ? cause.message : '保存失败');
      } finally {
        release?.();
        if (current()) {
          working.current = false;
          setBusy(false);
        }
      }
    }
  }
  releaseCapture.current = async () => {
    if (preparingAudio.current?.owner === operation) preparingAudio.current.abort.abort();
    const owner = capture.current;
    if (current() && live.current && owner) {
      await finish(await owner.stop(), 'interrupted');
      await owner.dispose();
      if (current()) setError('会议插件已停用，本次录音已结束，请检查保存状态。');
    }
  };
  return {
    record,
    researchBusy,
    analysisBusy,
    analysisError,
    analysisModel,
    researchError,
    setResearch,
    open,
    setOpen,
    speechModels,
    speechConfiguration,
    startError,
    transcriptionModel,
    setTranscriptionModel,
    audioSource,
    setAudioSource,
    systemAudioAvailable,
    speechModelsError,
    refreshSpeechModels,
    busy,
    starting,
    recording,
    interim,
    elapsed,
    error,
    pendingAudio,
    pendingState: !!pendingFinish.current,
    pendingTranscript: pending.current.length > 0,
    audioPending,
    audioError,
    blocked:
      recording ||
      busy ||
      !!pendingAudio ||
      audioPending > 0 ||
      !!audioError ||
      !!pendingFinish.current ||
      pending.current.length > 0,
    model,
    setAnalysisModel,
    start,
    stop,
    analyze,
    flush,
    retry: async () => {
      if (!current() || working.current) return;
      working.current = true;
      setBusy(true);
      try {
        await drainAudio(!live.current);
        await flush();
        if (pendingFinish.current) {
          await command({ action: 'state', ...pendingFinish.current });
          if (!current()) return;
          pendingFinish.current = null;
        }
        if (pendingAudio) await saveAudio(pendingAudio);
        void analyze().catch(() => undefined);
        if (current()) setError('');
      } catch (cause) {
        if (current()) setError(String(cause));
      } finally {
        if (current()) {
          working.current = false;
          setBusy(false);
        }
      }
    }
  };
}
export type UnifiedMeeting = ReturnType<typeof useUnifiedMeeting>;
