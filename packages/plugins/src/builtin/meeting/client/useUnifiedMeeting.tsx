import { getMeetingUIRuntime } from './runtime';
import type { MeetingUIBinding } from './registry';
import { useEffect, useRef, useState } from 'react';
import type { SessionMeeting, MeetingSource } from '@keeco/contracts';
import { apiCommand, apiQuery, uploadAgentAttachment } from '@keeco/shared/api';
import {
  fetchAsrPreference,
  fetchSpeechModels,
  type SpeechModelChoice
} from '@keeco/shared/api/asrStream';
import { MeetingTranscriptionController, type MeetingRecordingResult } from './transcription';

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
    let release: (() => void) | undefined;
    void getMeetingUIRuntime()
      .then((runtime) => {
        if (!stopped) {
          pluginBinding.current = runtime.registry.resolve();
          release = pluginBinding.current.acquire(() => releaseCapture.current());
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
  const [recording, setRecording] = useState(false);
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
  const [pendingAudio, setPendingAudio] = useState<Blob | null>(null);
  const pendingAudioId = useRef<string | null>(null);
  const ref = useRef(record);
  ref.current = record;
  const model = useRef<string | undefined>(undefined);
  const capture = useRef<MeetingTranscriptionController | undefined>(undefined);
  const pending = useRef<MeetingSource[]>([]);
  const pendingFinish = useRef<{
    status: 'paused' | 'ended' | 'interrupted';
    durationMs: number;
  } | null>(null);
  const offset = useRef(0);
  const started = useRef(0);
  const working = useRef(false);
  const live = useRef(false);
  const epoch = useRef('');
  epoch.current = `${accountId}:${sessionId}`;
  const operation = epoch.current;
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
  const accept = (value: SessionMeeting | null) => {
    if (current() && (!value || !ref.current || value.updatedAt >= ref.current.updatedAt)) {
      ref.current = value;
      setRecord(value);
    }
  };
  const command = async (body: unknown) => {
    const result = await apiCommand<{ meeting: SessionMeeting }>(path, body);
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
          pending.current.shift();
          localStorage.setItem(cacheKey, JSON.stringify(pending.current));
        }
      });
    chain.current = run;
    await run;
  }
  async function analyze() {
    if (!model.current || !sessionId) return;
    await flush();
    await command({ action: 'analyze', modelId: model.current });
  }
  const actions = useRef({ analyze, flush });
  actions.current = { analyze, flush };
  useEffect(() => {
    setRecord(null);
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
    setBusy(false);
    setRecording(false);
    setPendingAudio(null);
    setInterim('');
    if (!sessionId || !accountId) return;
    let stopped = false;
    async function read() {
      try {
        const value = await apiQuery<{ meeting: SessionMeeting | null }>(path);
        if (stopped) return;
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
    const tick = window.setInterval(() => {
      const value = ref.current;
      if (
        value &&
        value.analysis === 'idle' &&
        model.current &&
        (value.processedThrough < value.sources.length ||
          (value.status === 'ended' && !value.finalized))
      )
        void actions.current.analyze().catch((cause) => setError(String(cause.message ?? cause)));
    }, 15000);
    return () => {
      stopped = true;
      clearInterval(poll);
      clearInterval(tick);
      capture.current?.dispose();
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
    if (!recording && !busy && !pendingAudio && !pending.current.length) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [recording, busy, pendingAudio, record]);
  async function saveAudio(blob: Blob) {
    if (!pendingAudioId.current) {
      const file = await uploadAgentAttachment(
        new File([blob], '会议录音.webm', { type: blob.type })
      );
      pendingAudioId.current = file.id;
    }
    await command({ action: 'audio', id: pendingAudioId.current });
    pendingAudioId.current = null;
    setPendingAudio(null);
  }
  async function finish(
    result: MeetingRecordingResult,
    status: 'paused' | 'ended' | 'interrupted'
  ) {
    live.current = false;
    setRecording(false);
    setBusy(true);
    setInterim('');
    pendingFinish.current = { status, durationMs: Math.round(offset.current + result.elapsedMs) };
    if (result.audioBlob) setPendingAudio(result.audioBlob);
    try {
      await flush();
      await command({
        action: 'state',
        status,
        durationMs: Math.round(offset.current + result.elapsedMs)
      });
      pendingFinish.current = null;
      if (result.audioBlob) await saveAudio(result.audioBlob);
      if (result.audioLimitExceeded)
        setError('本段音频超过容量限制，转写已保存。请继续录制新片段。');
      void analyze().catch((cause) => setError(cause.message));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存失败，请重试保存');
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  async function start() {
    if (!sessionId || working.current || live.current || pendingAudio) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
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
          throw new Error('请选择转写模型，或在“设置 → 语音输入”保存个人语音服务。');
      }
      await flush();
      const value = await command({ action: 'start' });
      binding.assertActive();
      offset.current = value.durationMs;
      let position = value.sources.length;
      const owner = new MeetingTranscriptionController(
        {
          onSnapshot: (snapshot) => {
            if (current()) setInterim(snapshot.interimText);
          },
          onFlush: () => undefined,
          onStable: (text, duration) => {
            if (!current()) return;
            pending.current.push({
              position: ++position,
              elapsedMs: Math.round(offset.current + duration),
              text
            });
            try {
              localStorage.setItem(cacheKey, JSON.stringify(pending.current));
            } catch {
              setError('本机缓存不可用，正在尝试直接保存转写。');
            }
            void flush().catch((cause) => setError(`转写待保存：${cause.message}`));
          },
          onError: (message) => {
            if (current()) setError(message);
          },
          onInterrupted: (result) => {
            void finish(result, 'interrupted');
          }
        },
        transcriptionModel || undefined
      );
      capture.current = owner;
      await owner.start();
      binding.assertActive();
      started.current = Date.now();
      live.current = true;
      setRecording(true);
    } catch (cause) {
      capture.current?.dispose();
      live.current = false;
      setRecording(false);
      setError(cause instanceof Error ? cause.message : '录音启动失败');
      if (ref.current?.status === 'recording')
        await command({
          action: 'state',
          status: 'interrupted',
          durationMs: ref.current.durationMs
        }).catch(() => undefined);
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  async function stop(status: 'paused' | 'ended') {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    if (live.current && capture.current) await finish(await capture.current.stop(), status);
    else {
      try {
        await flush();
        await command({ action: 'state', status, durationMs: ref.current?.durationMs ?? 0 });
        await analyze();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : '保存失败');
      } finally {
        working.current = false;
        setBusy(false);
      }
    }
  }
  releaseCapture.current = async () => {
    if (live.current && capture.current) {
      await finish(await capture.current.stop(), 'interrupted');
      capture.current.dispose();
      setError('会议插件已停用，本次录音已结束，请检查保存状态。');
    }
  };
  return {
    record,
    open,
    setOpen,
    speechModels,
    transcriptionModel,
    setTranscriptionModel,
    speechModelsError,
    refreshSpeechModels,
    busy,
    recording,
    interim,
    elapsed,
    error,
    pendingAudio,
    blocked:
      recording || busy || !!pendingAudio || !!pendingFinish.current || pending.current.length > 0,
    model,
    start,
    stop,
    analyze,
    flush,
    retry: async () => {
      try {
        await flush();
        if (pendingFinish.current) {
          await command({ action: 'state', ...pendingFinish.current });
          pendingFinish.current = null;
        }
        if (pendingAudio) await saveAudio(pendingAudio);
        void analyze().catch(() => undefined);
        setError('');
      } catch (cause) {
        setError(String(cause));
      }
    }
  };
}
export type UnifiedMeeting = ReturnType<typeof useUnifiedMeeting>;
