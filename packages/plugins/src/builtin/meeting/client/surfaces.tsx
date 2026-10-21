import { useId, useState } from 'react';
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
  Download,
  Sparkles,
  CheckCheck,
  ListTodo,
  UserRound,
  CalendarDays
} from 'lucide-react';
import { Button } from '@keeco/components/basic/Controls';
import { Select } from '@keeco/components/basic';
import type { MeetingPoint } from '@keeco/contracts';
import { formatMeetingClock } from './transcription';
import { meetingMarkdown } from './markdown';
import type { UnifiedMeeting } from './useUnifiedMeeting';
import { resolveBrandingAsset, useBranding } from '@keeco/shared/branding';
import './UnifiedMeeting.css';

export function MeetingControls({ meeting: m }: { meeting: UnifiedMeeting }) {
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
      label: item.name,
      source: item.source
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
        <div className="sess-meeting-strip-actions">
          {m.recording ? (
            <Button size="small" disabled={m.busy} onClick={() => void m.stop('paused')}>
              <Pause size={14} />
              暂停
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
              <span className="sess-meeting-stop-label">结束录音</span>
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
      {m.record?.status === 'recording' && !m.recording && !m.busy ? (
        <small>录音未在此窗口运行；结束本段后可重新录音，已保存内容仍会保留。</small>
      ) : null}
      {m.busy ? <small role="status">正在保存录音与尾句…</small> : null}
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
  const tabId = useId();
  const [tab, setTab] = useState<'notes' | 'transcript'>('notes');
  const [selected, setSelected] = useState<number>();
  const value = m.record;
  function reference(point: MeetingPoint) {
    return (
      <span className="sess-meeting-sources">
        {point.sources.map((position) => (
          <Button
            key={position}
            aria-label={`定位转写 ${position}`}
            onClick={() => {
              setTab('transcript');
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
  function section(kind: 'notes' | 'decisions' | 'actions', title: string, points: MeetingPoint[]) {
    const Icon = kind === 'notes' ? NotebookPen : kind === 'decisions' ? CheckCheck : ListTodo;
    const empty = {
      notes: '讨论开始后，重点会自动整理在这里',
      decisions: '明确的决定会随着讨论自动归纳',
      actions: '行动事项和待确认问题会整理在这里'
    };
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
        ) : (
          <p className="sess-meeting-muted">{empty[kind]}</p>
        )}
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
            <span>让讨论留下清晰的下一步</span>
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
        <div className="sess-meeting-summary-state" role="status">
          <span className="sess-meeting-draft">AI 草案</span>
          <span>
            {value?.analysis === 'running'
              ? '正在更新…'
              : value?.revision
                ? '更新于 ' +
                  new Date(value.updatedAt).toLocaleTimeString('zh-CN', {
                    hour: '2-digit',
                    minute: '2-digit'
                  })
                : '随讨论持续更新'}
          </span>
          <Button
            aria-label="重新整理"
            title="重新整理"
            disabled={!value?.sources.length || value.analysis === 'running' || !m.model.current}
            onClick={() => void m.analyze().catch(() => undefined)}
          >
            <RefreshCw size={15} />
          </Button>
        </div>
        {value?.error ? <p role="alert">{value.error}</p> : null}
        {tab === 'notes' ? (
          <>
            {section(
              'notes',
              '讨论重点',
              [...(value?.digest?.notes ?? []), ...(value?.digest?.overview ?? [])].filter(
                (point, index, points) =>
                  points.findIndex((item) => item.text === point.text) === index
              )
            )}
            {section('decisions', '已形成的决定', value?.digest?.decisions ?? [])}
            {section('actions', '待办与待确认', [
              ...(value?.digest?.actions ?? []),
              ...(value?.digest?.questions ?? [])
            ])}
          </>
        ) : (
          <ol className="sess-meeting-original">
            {value?.sources.map((source) => (
              <li
                key={source.position}
                id={`meeting-source-${source.position}`}
                data-selected={selected === source.position}
              >
                <time>{formatMeetingClock(source.elapsedMs)}</time>
                <p>{source.text}</p>
              </li>
            ))}
            {m.interim ? <li className="sess-meeting-interim">{m.interim}</li> : null}
          </ol>
        )}
        {value?.audioIds.map((id, index) => (
          <div className="sess-meeting-audio" key={id}>
            <small>录音片段 {index + 1}</small>
            <audio
              controls
              preload="none"
              aria-label={`会议录音回放 ${index + 1}`}
              src={`/api/self/v1/agent-attachments/download?attachmentId=${encodeURIComponent(id)}`}
            />
          </div>
        ))}
      </div>
      <footer>
        <span>AI 草案 · 请核对原文</span>

        <Button disabled={!value?.sources.length} onClick={download}>
          <Download size={14} />
          导出
        </Button>
      </footer>
    </aside>
  );
}
