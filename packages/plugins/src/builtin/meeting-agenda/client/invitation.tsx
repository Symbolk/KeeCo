import { useEffect, useRef, useState } from 'react';
import {
  agendaProviderLabels,
  supportedAgendaProviders,
  type AgendaTextDraft
} from '@keeco/contracts';
import { Button, Input, Modal, Select } from '@keeco/components/basic';
import { createClientIdempotencyKey } from '@keeco/shared/api';
import { apiCommand } from '@keeco/shared/api/client';

const path = '/api/v1/meeting-agenda';
function localTime(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function InvitationDialog({
  open,
  onClose,
  onSaved,
  assertActive
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  assertActive: () => void;
}) {
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<AgendaTextDraft>();
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'parse' | 'save'>();
  const pending = useRef(false);
  const live = useRef(true);
  const commandKey = useRef(createClientIdempotencyKey('agenda-invitation'));
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  async function run(action: 'parse' | 'save') {
    if (pending.current) return;
    pending.current = true;
    setBusy(action);
    setError('');
    try {
      assertActive();
      if (action === 'parse') {
        const result = await apiCommand<{ draft: AgendaTextDraft }>(path, {
          action: 'parse-invitation',
          text,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
        });
        if (live.current) {
          setDraft(result.draft);
          setStartsAt(localTime(result.draft.startsAt));
          setEndsAt(localTime(result.draft.endsAt));
        }
      } else if (draft) {
        await apiCommand(path, {
          action: 'save-invitation',
          commandKey: commandKey.current,
          draft: {
            ...draft,
            joinUrl: draft.joinUrl?.trim() || null,
            startsAt: startsAt ? new Date(startsAt).toISOString() : null,
            endsAt: endsAt ? new Date(endsAt).toISOString() : null
          }
        });
        if (live.current) {
          setText('');
          setDraft(undefined);
          setStartsAt('');
          setEndsAt('');
          commandKey.current = createClientIdempotencyKey('agenda-invitation');
          onSaved();
        }
      }
    } catch (cause) {
      if (live.current) setError(cause instanceof Error ? cause.message : '操作失败，请重试。');
    } finally {
      pending.current = false;
      if (live.current) setBusy(undefined);
    }
  }
  return (
    <Modal
      title="文本生成日程"
      open={open}
      overlaySize="standard"
      footer={null}
      onCancel={() => {
        if (!busy) onClose();
      }}
      closable={!busy}
      mask={{ closable: !busy }}
    >
      <form
        className="meeting-agenda-form"
        onSubmit={(event) => {
          event.preventDefault();
          void run(draft ? 'save' : 'parse');
        }}
      >
        <label>
          会议邀请
          <Input.TextArea
            aria-label="会议邀请"
            rows={5}
            maxLength={20000}
            value={text}
            disabled={!!busy}
            placeholder="粘贴飞书或腾讯会议邀请"
            onChange={(event) => {
              setText(event.target.value);
              setDraft(undefined);
              setError('');
            }}
          />
        </label>
        <p>使用默认会话模型解析，原文将发送给该模型服务。</p>
        {busy === 'parse' && <p role="status">正在解析…</p>}
        {error && <p role="alert">{error}</p>}
        {draft && (
          <>
            <label>
              会议平台
              <Select
                aria-label="会议平台"
                value={draft.provider ?? undefined}
                disabled={!!busy}
                options={supportedAgendaProviders.map((value) => ({
                  value,
                  label: agendaProviderLabels[value]
                }))}
                onChange={(provider) => setDraft({ ...draft, provider })}
              />
            </label>
            <label>
              会议主题
              <Input
                aria-label="会议主题"
                required
                maxLength={500}
                value={draft.title}
                disabled={!!busy}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              />
            </label>
            <label>
              开始时间
              <Input
                aria-label="开始时间"
                type="datetime-local"
                value={startsAt}
                disabled={!!busy}
                onChange={(event) => setStartsAt(event.target.value)}
              />
            </label>
            <label>
              结束时间
              <Input
                aria-label="结束时间"
                type="datetime-local"
                value={endsAt}
                disabled={!!busy}
                onChange={(event) => setEndsAt(event.target.value)}
              />
            </label>
            <p>
              时区：{Intl.DateTimeFormat().resolvedOptions().timeZone}
              {!startsAt ? ' · 开始时间待确认' : ''}
            </p>
            <label>
              入会链接
              <Input
                aria-label="入会链接"
                type="url"
                maxLength={4096}
                value={draft.joinUrl ?? ''}
                disabled={!!busy}
                onChange={(event) => setDraft({ ...draft, joinUrl: event.target.value || null })}
              />
            </label>
          </>
        )}
        <div className="meeting-agenda-actions">
          <Button
            type="text"
            htmlType="submit"
            loading={!!busy}
            disabled={!text.trim() || (!!draft && (!draft.provider || !draft.title.trim()))}
          >
            {draft ? '保存日程' : '解析日程'}
          </Button>
          {draft && (
            <Button type="text" disabled={!!busy} onClick={() => void run('parse')}>
              重新解析
            </Button>
          )}
        </div>
      </form>
    </Modal>
  );
}
