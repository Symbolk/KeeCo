import { localizedText } from '@keeco/contracts';
import { useTranslation } from 'react-i18next';
import { useEffect, useId, useRef, useState } from 'react';
import {
  Mic,
  Pause,
  Play,
  Square,
  X,
  Clock3,
  RefreshCw,
  CircleDot,
  AudioLines,
  NotebookPen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Sparkles,
  CheckCheck,
  ListTodo,
  UserRound,
  CalendarDays,
  ListChecks,
  CircleHelp,
  TriangleAlert,
  CircleAlert,
  Settings2
} from 'lucide-react';
import { Button } from '@keeco/components/basic/Controls';
import { Select, UnifiedSearchInput } from '@keeco/components/basic';
import { meetingCaptureIssueLabel, type MeetingPoint } from '@keeco/contracts';
import { formatMeetingClock } from './transcription';
import { meetingMarkdown } from './markdown';
import { nearbyMeetingAudio } from './audioEvidence';
import type { UnifiedMeeting } from './useUnifiedMeeting';
import { resolveBrandingAsset, useBranding } from '@keeco/shared/branding';
import './UnifiedMeeting.css';

export function MeetingControls({
  meeting: m,
  onConfigureSpeech
}: {
  meeting: UnifiedMeeting;
  onConfigureSpeech?: () => void;
}) {
  const { i18n } = useTranslation();
  if (!m.open && !m.record) return null;
  const modelOptions = [
    { value: '', label: '个人语音配置', source: '使用已保存的语音服务' },
    ...(m.transcriptionModel &&
    !m.speechModels.some((item) => item.modelId === m.transcriptionModel)
      ? [
          {
            value: m.transcriptionModel,
            label: '所选模型暂不可用',
            source: '请选择其他模型',
            disabled: true
          }
        ]
      : []),
    ...m.speechModels.map((item) => ({
      value: item.modelId,
      label: localizedText(item.name, i18n.language),
      source: localizedText(item.source, i18n.language)
    }))
  ];
  return (
    <section className="sess-meeting-strip" aria-label="会议录音">
      <div className="sess-meeting-strip-main">
        <div className="sess-meeting-strip-status">
          <span className="sess-meeting-indicator" data-recording={m.recording}>
            <CircleDot size={15} />
          </span>
          <strong>
            {m.recording
              ? '录音中'
              : m.record?.status === 'ended'
                ? '会议已结束'
                : m.record?.status === 'recording'
                  ? '录音待恢复'
                  : m.record?.status === 'interrupted'
                    ? '录音已中断'
                    : m.record
                      ? '录音已暂停'
                      : '会议模式'}
          </strong>
          <time role="timer">{formatMeetingClock(m.elapsed)}</time>
        </div>
        <div className="sess-meeting-model-choice">
          <Select
            aria-label="转写模型"
            title={m.recording ? '暂停录音后可切换转写模型' : '选择转写模型'}
            value={m.transcriptionModel}
            disabled={m.recording || m.busy}
            onChange={m.setTranscriptionModel}
            variant="borderless"
            prefix={<AudioLines size={15} aria-hidden />}
            showSearch={{
              filterOption: (input, option) =>
                `${option?.label ?? ''} ${option?.source ?? ''}`
                  .toLocaleLowerCase()
                  .includes(input.toLocaleLowerCase())
            }}
            options={modelOptions}
            optionRender={(option) => (
              <div className="sess-meeting-model-option">
                <span>{option.data.label}</span>
                <small>{option.data.source}</small>
              </div>
            )}
            notFoundContent="没有匹配的转写模型"
            popupRender={(menu) => (
              <>
                <div className="sess-meeting-model-heading">
                  <span>转写模型</span>
                  <Button
                    size="small"
                    aria-label="刷新转写模型"
                    title="刷新转写模型"
                    disabled={m.recording || m.busy}
                    onClick={() => void m.refreshSpeechModels()}
                  >
                    <RefreshCw size={14} aria-hidden />
                  </Button>
                </div>
                {menu}
              </>
            )}
          />
        </div>
        {m.systemAudioAvailable && (
          <Select
            aria-label="录音来源"
            variant="borderless"
            value={m.audioSource}
            disabled={m.recording || m.busy}
            onChange={m.setAudioSource}
            options={[
              { value: 'system-and-microphone', label: '系统声音＋麦克风' },
              { value: 'microphone', label: '仅麦克风' }
            ]}
          />
        )}
        <div className="sess-meeting-strip-actions" role="group" aria-label="录音工具">
          {onConfigureSpeech ? (
            <Button
              size="small"
              aria-label="会议语音设置"
              title={m.recording ? '暂停录音后可修改语音设置' : '会议语音设置'}
              disabled={m.recording || m.busy}
              onClick={onConfigureSpeech}
            >
              <Settings2 size={15} aria-hidden />
            </Button>
          ) : null}
          {m.recording ? (
            <Button
              size="small"
              aria-label="暂停"
              title="暂停录音"
              disabled={m.busy}
              onClick={() => void m.stop('paused')}
            >
              <Pause size={14} />
            </Button>
          ) : (
            <Button
              size="small"
              type="primary"
              disabled={m.busy || !!m.pendingAudio || m.record?.status === 'recording'}
              onClick={() => void m.start()}
            >
              <Play size={14} />
              {m.record ? '继续录音' : '开始会议录音'}
            </Button>
          )}
          {m.record && m.record.status !== 'ended' ? (
            <Button
              size="small"
              aria-label="结束会议"
              title="结束会议"
              disabled={m.busy}
              onClick={() => void m.stop('ended')}
            >
              <Square size={13} />
            </Button>
          ) : null}
          <Button
            size="small"
            onClick={() => m.setOpen(!m.open)}
            aria-label="切换会议记录"
            title="会议记录"
            aria-pressed={m.open}
          >
            <NotebookPen size={16} />
          </Button>
        </div>
      </div>
      {m.speechModelsError ? <small role="status">{m.speechModelsError}</small> : null}
      {!m.recording &&
      !m.transcriptionModel &&
      m.speechConfiguration &&
      m.speechConfiguration !== 'configured' ? (
        <div className="sess-meeting-strip-notice" role="status">
          <span>
            {m.speechConfiguration === 'loading'
              ? '正在读取语音配置…'
              : m.speechConfiguration === 'unavailable'
                ? '语音配置读取失败'
                : m.speechConfiguration === 'browser'
                  ? '会议转写需要流式语音服务'
                  : '尚未配置个人语音服务'}
          </span>
          {onConfigureSpeech && m.speechConfiguration !== 'loading' ? (
            <Button size="small" disabled={m.busy} onClick={onConfigureSpeech}>
              配置语音
            </Button>
          ) : null}
        </div>
      ) : null}
      {m.startError ? (
        <div className="sess-meeting-strip-notice" role="alert">
          <span>{m.startError}</span>
          <Button size="small" disabled={m.busy} onClick={() => void m.start()}>
            重试录音
          </Button>
        </div>
      ) : null}
      {m.audioError || (!m.recording && m.audioPending > 0) ? (
        <div className="sess-meeting-strip-notice" role="alert">
          <span>{m.audioError || `${m.audioPending} 段录音待恢复保存`}</span>
          <Button size="small" disabled={m.busy} onClick={() => void m.retry()}>
            恢复保存
          </Button>
        </div>
      ) : null}
      {m.record?.status === 'recording' && !m.recording && !m.busy ? (
        <small>录音未在此窗口运行；结束本段后可重新录音，已保存内容仍会保留。</small>
      ) : null}
      {m.busy ? (
        <small role="status">{m.starting ? '正在启动录音…' : '正在保存录音与尾句…'}</small>
      ) : null}
      {m.error ? (
        <div className="sess-meeting-strip-notice" role="alert">
          <span>{m.error}</span>{' '}
          <Button size="small" disabled={m.busy} onClick={() => void m.retry()}>
            重试保存
          </Button>
        </div>
      ) : null}
    </section>
  );
}

export function MeetingTranscript({ meeting: m }: { meeting: UnifiedMeeting }) {
  const [expanded, setExpanded] = useState(false);
  if (!m.record) return null;
  const sources = expanded ? m.record.sources : m.record.sources.slice(-2);
  return (
    <div className="sess-meeting-transcript-group">
      <div className="sess-meeting-start">
        <time>
          {new Date(m.record.createdAt).toLocaleTimeString('zh-CN', {
            hour: '2-digit',
            minute: '2-digit'
          })}
        </time>
        开始录音
      </div>
      <section className="sess-meeting-timeline" aria-label="会议实时转写">
        <header>
          <Mic size={22} />
          <strong>实时转写 · {m.record.sources.length} 段</strong>
          <span className="sess-meeting-strip-spacer" />
          <Button
            disabled={m.record.sources.length <= 2}
            onClick={() => setExpanded(!expanded)}
            aria-expanded={expanded}
          >
            {expanded ? '收起原文' : '展开原文'}
            <ChevronDown size={15} />
          </Button>
        </header>
        {sources.map((source) => (
          <p key={source.position}>
            <time>{formatMeetingClock(source.elapsedMs)}</time>
            <span>{source.text}</span>
          </p>
        ))}
        {m.recording ? (
          <p className="sess-meeting-interim">
            <AudioLines size={24} />
            <span>{m.interim || '正在识别…'}</span>
          </p>
        ) : null}
        {!sources.length && !m.recording ? (
          <p className="sess-meeting-muted">开始录音后，转写会出现在这里。</p>
        ) : null}
      </section>
    </div>
  );
}

export function MeetingFeedback({
  meeting: m,
  update
}: {
  meeting: UnifiedMeeting;
  update: NonNullable<UnifiedMeeting['record']>['feedback'][number];
}) {
  const { profile: branding } = useBranding();
  return (
    <section className="sess-meeting-feedback" aria-label="会议主动总结">
      <header>
        <img className="sess-turn-mark" src={resolveBrandingAsset(branding, 'logo_mark')} alt="" />
        <strong>KeeCo</strong>
        <span>
          {update.final ? '会议总结' : '阶段总结'} · {formatMeetingClock(update.elapsedMs)}
        </span>
      </header>
      {update.points.map((point, index) => (
        <p key={index}>{point.text}</p>
      ))}
      <div className="sess-meeting-update">
        <NotebookPen size={16} />
        <span>会议记录已更新</span>
        <Button onClick={() => m.setOpen(true)}>查看记录与依据 →</Button>
      </div>
    </section>
  );
}

export function MeetingRecordPane({
  meeting: m,
  embedded = false
}: {
  meeting: UnifiedMeeting;
  embedded?: boolean;
}) {
  return <MeetingRecordContent key={m.record?.id ?? 'pending'} meeting={m} embedded={embedded} />;
}

function MeetingRecordContent({
  meeting: m,
  embedded
}: {
  meeting: UnifiedMeeting;
  embedded: boolean;
}) {
  const tabId = useId();
  const [tab, setTab] = useState<'notes' | 'transcript'>('notes');
  const [selected, setSelected] = useState<number>();
  const [query, setQuery] = useState('');
  const [selectedAudio, setSelectedAudio] = useState<string>();
  const [locatedAudio, setLocatedAudio] = useState<string>();
  const audioPlayer = useRef<HTMLAudioElement>(null);
  const value = m.record;
  const audioIds = value?.audioIds ?? [];
  const audioIndex = Math.max(0, audioIds.indexOf(selectedAudio ?? ''));
  const audioId = audioIds[audioIndex];
  const audioSegment = value?.audioSegments?.find((item) => item.attachmentId === audioId);
  useEffect(() => {
    const player = audioPlayer.current;
    return () => player?.pause();
  }, [audioId]);
  function chooseAudio(id: string) {
    setSelectedAudio(id);
    setLocatedAudio(undefined);
  }
  function audioLabel(id: string, index: number) {
    const segment = value?.audioSegments?.find((item) => item.attachmentId === id);
    return `片段 ${index + 1} / ${audioIds.length}${segment ? ` · ${formatMeetingClock(segment.startMs)}–${formatMeetingClock(segment.endMs)}` : ''}`;
  }
  const filteredSources =
    value?.sources.filter((source) =>
      source.text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
    ) ?? [];
  function reference(point: MeetingPoint) {
    return (
      <span className="sess-meeting-sources">
        {point.sources.map((position) => (
          <Button
            key={position}
            aria-label={`定位转写 ${position}`}
            title="定位原文；时间为转写接收时间"
            onClick={() => {
              setTab('transcript');
              setQuery('');
              setSelected(position);
              requestAnimationFrame(() =>
                document
                  .getElementById(`meeting-source-${position}`)
                  ?.scrollIntoView({ block: 'nearest' })
              );
            }}
          >
            <Clock3 size={14} />
            {formatMeetingClock(value?.sources[position - 1]?.elapsedMs ?? 0)}
          </Button>
        ))}
      </span>
    );
  }
  function section(
    kind: 'notes' | 'decisions' | 'actions' | 'requirements' | 'issues' | 'risks' | 'questions',
    title: string,
    points: MeetingPoint[]
  ) {
    if (!points.length) return null;
    const Icon = {
      notes: NotebookPen,
      decisions: CheckCheck,
      actions: ListTodo,
      requirements: ListChecks,
      issues: CircleAlert,
      risks: TriangleAlert,
      questions: CircleHelp
    }[kind];
    return (
      <section className="sess-meeting-note-section" data-kind={kind}>
        <h3>
          <Icon size={17} aria-hidden="true" />
          {title}
          <span className="sess-meeting-section-count" aria-label={`${points.length} 条`}>
            {String(points.length).padStart(2, '0')}
          </span>
        </h3>
        {points.length ? (
          <ul>
            {points.map((point, index) => (
              <li key={index}>
                <span>{point.text}</span>
                {'owner' in point ? (
                  <div className="sess-meeting-action-meta">
                    <span>
                      <UserRound size={12} aria-hidden="true" />
                      负责人：{String(point.owner)}
                    </span>
                    <span>
                      <CalendarDays size={12} aria-hidden="true" />
                      期限：{'due' in point ? String(point.due) : '待确认'}
                    </span>
                  </div>
                ) : null}
                {reference(point)}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    );
  }
  function download() {
    if (!value) return;
    const url = URL.createObjectURL(
      new Blob([meetingMarkdown(value)], { type: 'text/markdown;charset=utf-8' })
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = '会议笔记与纪要.md';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <aside className="sess-meeting-pane" aria-label="会议记录" data-embedded={embedded}>
      {!embedded ? (
        <header>
          <span className="sess-meeting-pane-symbol" aria-hidden="true">
            <NotebookPen size={20} />
          </span>
          <div className="sess-meeting-pane-title">
            <strong>会议记录</strong>
          </div>
          <span className="sess-meeting-strip-spacer" />
          <Button aria-label="关闭会议记录" onClick={() => m.setOpen(false)}>
            <X size={18} />
          </Button>
        </header>
      ) : null}
      <div
        className="sess-meeting-tabs"
        role="tablist"
        aria-label="会议记录内容"
        onKeyDown={(event) => {
          const next =
            event.key === 'Home'
              ? 'notes'
              : event.key === 'End'
                ? 'transcript'
                : ['ArrowLeft', 'ArrowRight'].includes(event.key)
                  ? tab === 'notes'
                    ? 'transcript'
                    : 'notes'
                  : null;
          if (!next) return;
          event.preventDefault();
          setTab(next);
          document.getElementById(`${tabId}-${next}`)?.focus();
        }}
      >
        <Button
          role="tab"
          id={`${tabId}-notes`}
          aria-controls={`${tabId}-panel`}
          tabIndex={tab === 'notes' ? 0 : -1}
          aria-selected={tab === 'notes'}
          onClick={() => setTab('notes')}
        >
          <Sparkles size={15} aria-hidden="true" />
          AI 整理
        </Button>
        <Button
          role="tab"
          id={`${tabId}-transcript`}
          aria-controls={`${tabId}-panel`}
          tabIndex={tab === 'transcript' ? 0 : -1}
          aria-selected={tab === 'transcript'}
          onClick={() => setTab('transcript')}
        >
          <AudioLines size={15} aria-hidden="true" />
          原始转写
        </Button>
      </div>
      <div
        className="sess-meeting-pane-body"
        role="tabpanel"
        id={`${tabId}-panel`}
        aria-labelledby={`${tabId}-${tab}`}
      >
        {tab === 'notes' ? (
          <div className="sess-meeting-summary-state" role="status">
            <span className="sess-meeting-draft">AI 草案</span>
            <span title="在会话输入框选择模型；转写模型只负责语音识别。">
              {m.analysisModelName ? `整理：${m.analysisModelName}` : '整理模型未选择'}
            </span>
            <span>
              {value?.analysis === 'running'
                ? '正在更新…'
                : value?.revision
                  ? `已整理 ${value.processedThrough}/${value.sources.length} 段`
                  : !m.model.current
                    ? '选择聊天模型以启用整理'
                    : '等待整理'}
            </span>
            <Button
              aria-label="重新整理"
              title="重新整理"
              disabled={!value?.sources.length || value.analysis === 'running' || !m.model.current}
              onClick={() => void m.analyze(true).catch(() => undefined)}
            >
              <RefreshCw size={15} />
            </Button>
          </div>
        ) : null}
        {value?.error ? <p role="alert">{value.error}</p> : null}
        {value?.captureIssues?.length ? (
          <details className="sess-meeting-capture-issues">
            <summary>{value.captureIssues.length} 次采集中断 · 请核对缺失内容</summary>
            <ul>
              {value.captureIssues.map((issue) => (
                <li key={issue.captureId}>
                  {formatMeetingClock(issue.atMs)} · {meetingCaptureIssueLabel(issue.reason)}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {tab === 'notes' ? (
          <>
            {!value?.digest || !Object.values(value.digest).some((points) => points?.length) ? (
              <p className="sess-meeting-muted">
                {value?.sources.length
                  ? '有新内容后自动整理，也可手动更新。'
                  : '开始录音，或继续当前讨论。'}
              </p>
            ) : null}
            {section(
              'notes',
              '讨论重点',
              [...(value?.digest?.notes ?? []), ...(value?.digest?.overview ?? [])].filter(
                (point, index, points) =>
                  points.findIndex((item) => item.text === point.text) === index
              )
            )}
            {section('decisions', '决定', value?.digest?.decisions ?? [])}
            {section('requirements', '需求', value?.digest?.requirements ?? [])}
            {section('issues', '问题', value?.digest?.issues ?? [])}
            {section('risks', '风险', value?.digest?.risks ?? [])}
            {section('actions', '待办', value?.digest?.actions ?? [])}
            {section('questions', '待确认', value?.digest?.questions ?? [])}
          </>
        ) : (
          <>
            <UnifiedSearchInput
              aria-label="搜索会议原文"
              placeholder="搜索原文"
              value={query}
              onChange={setQuery}
            />
            <p className="sess-meeting-muted" role="status">
              {query.trim()
                ? `${filteredSources.length} / ${value?.sources.length ?? 0} 段`
                : `${value?.sources.length ?? 0} 段原文 · 转写可能有误，请结合录音核对`}
            </p>
            <ol className="sess-meeting-original">
              {filteredSources.map((source) => (
                <li
                  key={source.position}
                  id={`meeting-source-${source.position}`}
                  data-selected={selected === source.position}
                >
                  <div className="sess-meeting-source-tools">
                    <time title="转写接收时间，并非精确发言时间">
                      {formatMeetingClock(source.elapsedMs)}
                    </time>
                    <Button
                      aria-label={`定位转写 ${source.position} 附近录音`}
                      title={
                        value && nearbyMeetingAudio(value, source)
                          ? '按转写接收时间查找附近录音片段，并非逐句音频对齐'
                          : '此时间附近暂无已保存的录音片段'
                      }
                      disabled={!value || !nearbyMeetingAudio(value, source)}
                      onClick={() => {
                        const segment = value && nearbyMeetingAudio(value, source);
                        if (!segment) return;
                        setSelectedAudio(segment.attachmentId);
                        setLocatedAudio(segment.attachmentId);
                        requestAnimationFrame(() => {
                          const player = audioPlayer.current;
                          player?.scrollIntoView({ block: 'nearest' });
                          player?.focus({ preventScroll: true });
                        });
                      }}
                    >
                      <AudioLines size={14} aria-hidden />
                    </Button>
                  </div>
                  <p>{source.text}</p>
                </li>
              ))}
              {m.interim && !query.trim() ? (
                <li className="sess-meeting-interim">{m.interim}</li>
              ) : null}
            </ol>
          </>
        )}
        {audioId ? (
          <div className="sess-meeting-audio" data-selected={locatedAudio === audioId}>
            <div className="sess-meeting-audio-tools" role="group" aria-label="录音片段导航">
              <Select
                aria-label="录音片段"
                variant="borderless"
                value={audioId}
                onChange={chooseAudio}
                showSearch={{ optionFilterProp: 'label' }}
                options={audioIds.map((id, index) => ({ value: id, label: audioLabel(id, index) }))}
              />
              <Button
                aria-label="上一段录音"
                title="上一段录音"
                disabled={audioIndex === 0}
                onClick={() => chooseAudio(audioIds[audioIndex - 1]!)}
              >
                <ChevronLeft size={16} aria-hidden />
              </Button>
              <Button
                aria-label="下一段录音"
                title="下一段录音"
                disabled={audioIndex === audioIds.length - 1}
                onClick={() => chooseAudio(audioIds[audioIndex + 1]!)}
              >
                <ChevronRight size={16} aria-hidden />
              </Button>
            </div>
            {locatedAudio === audioId ? (
              <small role="status">附近录音 · 按转写接收时间定位，请播放核对</small>
            ) : null}
            {audioSegment?.complete === false ? <small>中断恢复，末尾可能缺失</small> : null}
            <audio
              key={audioId}
              ref={audioPlayer}
              tabIndex={0}
              controls
              preload="none"
              aria-label={`会议录音回放 ${audioIndex + 1}`}
              src={`/api/self/v1/agent-attachments/download?attachmentId=${encodeURIComponent(audioId)}`}
            />
          </div>
        ) : null}
      </div>
      <footer>
        <span>
          {value?.audioIds.length ?? 0} 段录音 · {formatMeetingClock(m.elapsed)}
          {m.audioPending > 0 ? ` · 本机 ${m.audioPending} 段待保存` : ''}
        </span>

        <Button
          aria-label="导出"
          title="导出纪要与完整原文"
          disabled={!value?.sources.length}
          onClick={download}
        >
          <Download size={14} />
        </Button>
      </footer>
    </aside>
  );
}
