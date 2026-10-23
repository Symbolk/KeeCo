import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@keeco/components/basic/Controls';
import { fetchAsrPreference } from '../../shared/api/asrStream';
import {
  MeetingTranscriptionController,
  formatMeetingClock,
  type MeetingRecordingResult,
  type MeetingTranscriptionSnapshot
} from '../pages/meetingTranscription';
import './SessionMeetingRecorder.css';
import { MeetingLiveWorkspace } from './MeetingLiveWorkspace';
import { emptyMeetingDraft, meetingMarkdown } from './meetingIntelligence';
import {
  MeetingIntelligenceController,
  type MeetingIntelligenceSnapshot
} from './meetingIntelligenceController';

export function SessionMeetingRecorder({
  onTranscript,
  onFiles,
  onBusyChange,
  onClose,
  accountId,
  scope = 'new',
  modelId
}: {
  onTranscript: (text: string) => void;
  onFiles: (files: File[]) => Promise<void>;
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
  accountId?: string;
  scope?: string;
  modelId?: string;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const intelligence = useRef<MeetingIntelligenceController | null>(null);
  const model = useRef(modelId);
  model.current = modelId;
  const offset = useRef(0);
  const [live, setLive] = useState<MeetingIntelligenceSnapshot>({
    draft: emptyMeetingDraft(),
    busy: false,
    error: '',
    storageError: ''
  });
  useEffect(() => {
    const owner = new MeetingIntelligenceController(accountId, scope, () => model.current, setLive);
    intelligence.current = owner;
    setLive(owner.snapshot);
    if (owner.snapshot.draft.job) void owner.refresh(owner.snapshot.draft.job.final);
    const timer = window.setInterval(() => owner.tick(), 15000);
    return () => {
      clearInterval(timer);
      owner.dispose();
      if (intelligence.current === owner) intelligence.current = null;
    };
  }, [accountId, scope]);
  const [snapshot, setSnapshot] = useState<MeetingTranscriptionSnapshot>({
    phase: 'idle',
    startedAt: null,
    charCount: 0,
    bufferedChars: 0,
    interimText: ''
  });
  const [starting, setStarting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [audio, setAudio] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const callbacks = useRef({ onTranscript, onFiles, onBusyChange });
  callbacks.current = { onTranscript, onFiles, onBusyChange };
  const controller = useRef<MeetingTranscriptionController | null>(null);
  const mounted = useRef(true);
  const finishing = useRef(false);
  const startingRef = useRef(false);
  const transcript = useRef('');
  const busy = starting || saving || live.busy || snapshot.phase !== 'idle';

  useEffect(() => {
    callbacks.current.onBusyChange(busy);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    if (busy) window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [busy]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.dispose();
      callbacks.current.onBusyChange(false);
    };
  }, []);
  useEffect(() => {
    if (!audio) return;
    const url = URL.createObjectURL(audio);
    setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [audio]);
  useEffect(() => {
    if (!snapshot.startedAt) return;
    const startedAt = snapshot.startedAt;
    const timer = window.setInterval(() => setElapsed(Date.now() - startedAt), 1000);
    return () => window.clearInterval(timer);
  }, [snapshot.startedAt]);

  async function retain(result: MeetingRecordingResult) {
    if (!mounted.current || finishing.current) return;
    finishing.current = true;
    setSaving(true);
    setElapsed(result.elapsedMs);
    setAudio(result.audioBlob);
    const owner = intelligence.current;
    owner?.duration(offset.current + result.elapsedMs);
    if (model.current) await owner?.refresh(true);
    if (!mounted.current) return;
    const files: File[] = [];
    // Names are presentation only; attachment IDs are assigned by the backend.
    if (result.audioBlob)
      files.push(new File([result.audioBlob], '会议录音.webm', { type: result.audioBlob.type }));
    if (transcript.current)
      files.push(new File([transcript.current], '会议转写.txt', { type: 'text/plain' }));
    if (owner?.snapshot.draft.digest)
      files.push(
        new File([meetingMarkdown(owner.snapshot.draft)], '会议笔记与纪要.md', {
          type: 'text/markdown'
        })
      );
    try {
      if (files.length) await callbacks.current.onFiles(files);
      if (mounted.current)
        setMessage('录音已停止。转写和会议记录已保留，附件保存状态见输入框；AI 整理进度见上方。');
    } catch {
      if (mounted.current) setError('附件保存失败。转写仍在草稿中，可下载录音后重试。');
    } finally {
      if (mounted.current) {
        if (result.audioLimitExceeded)
          setError('录音超过 10 MB，未保留音频附件；完整转写仍在草稿中。');
        else if (!result.audioBlob)
          setError((prior) => prior || '本次未获得可保存的录音，已识别文字仍保留在草稿中。');
        setSaving(false);
      }
    }
  }

  async function start() {
    if (startingRef.current || busy) return;
    startingRef.current = true;
    setStarting(true);
    setError('');
    setMessage('');
    try {
      const preference = await fetchAsrPreference();
      if (!mounted.current) return;
      if (preference.mode !== 'stream' || !preference.configured)
        throw new Error('请先在“设置 → 语音输入”选择流式识别并保存个人语音服务。');
      transcript.current = '';
      finishing.current = false;
      setAudio(null);
      setAudioUrl('');
      setElapsed(0);
      offset.current = intelligence.current?.snapshot.draft.durationMs ?? 0;
      let first = true;
      const capture = new MeetingTranscriptionController({
        onSnapshot: (value) => {
          if (mounted.current) setSnapshot(value);
        },
        onFlush: () => undefined,
        onStable: (text, elapsedMs) => {
          if (!mounted.current) return;
          const line = `【会议转写 ${formatMeetingClock(elapsedMs)}】${text}`;
          transcript.current += `${line}\n`;
          intelligence.current?.add(text, offset.current + elapsedMs);
          callbacks.current.onTranscript(`${first ? '会议录音转写：\n' : ''}${line}`);
          first = false;
        },
        onError: (text) => {
          if (mounted.current) setError(text);
        },
        onInterrupted: (result) => {
          void retain(result);
        }
      });
      controller.current = capture;
      await capture.start();
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : '会议录音启动失败');
    } finally {
      startingRef.current = false;
      if (mounted.current) setStarting(false);
    }
  }

  async function stop() {
    const capture = controller.current;
    if (!capture) return;
    await retain(await capture.stop());
  }

  return (
    <section className="sess-meeting-recorder" aria-label={interfaceCopy('会议录音')}>
      <div className="sess-meeting-recorder-actions">
        <strong>{interfaceCopy('会议录音')}</strong>
        <span role="timer">{formatMeetingClock(elapsed)}</span>
        {snapshot.phase === 'recording' || snapshot.phase === 'stopping' ? (
          <Button
            htmlType="button"
            disabled={snapshot.phase === 'stopping'}
            onClick={() => void stop()}
          >
            {snapshot.phase === 'stopping'
              ? interfaceCopy('正在完成会议转写…')
              : interfaceCopy('停止并保存会议录音')}
          </Button>
        ) : (
          <Button
            htmlType="button"
            disabled={starting || saving || live.busy}
            onClick={() => void start()}
          >
            {starting
              ? interfaceCopy('正在连接语音服务…')
              : saving
                ? interfaceCopy('正在保存会议附件…')
                : interfaceCopy('开始会议录音')}
          </Button>
        )}
        <Button htmlType="button" disabled={busy} onClick={onClose}>
          {interfaceCopy('关闭会议录音')}
        </Button>
      </div>
      <p>
        {interfaceCopy(
          '实时转写、AI 笔记与纪要同步更新。稳定文字保留在草稿中，单段录音接近 10 MB 时自动保存，可继续录制。'
        )}
      </p>
      {!busy && !audioUrl ? (
        <Link to="/settings?section=voice">{interfaceCopy('设置语音服务')}</Link>
      ) : null}
      <MeetingLiveWorkspace
        snapshot={live}
        interim={snapshot.interimText}
        modelAvailable={Boolean(modelId && accountId)}
        canNavigate={!busy}
        onRefresh={() => void intelligence.current?.refresh(snapshot.phase === 'idle')}
      />
      {error ? <p role="alert">{error}</p> : null}
      {message ? <p role="status">{message}</p> : null}
      {audioUrl ? (
        <div className="sess-meeting-recorder-actions">
          <audio controls src={audioUrl} aria-label={interfaceCopy('会议录音回放')} />
          <a href={audioUrl} download="会议录音.webm">
            {interfaceCopy('下载会议录音')}
          </a>
        </div>
      ) : null}
    </section>
  );
}
