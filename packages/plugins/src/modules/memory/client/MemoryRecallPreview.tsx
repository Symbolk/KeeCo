import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import './MemoryRecallPreview.css';
import { Eye } from 'lucide-react';
import { useSurfaceSignal } from '@keeco/shared/pluginUI/index';
import { useEffect, useId, useRef, useState } from 'react';
import { Button, Input, Modal, ContentState } from '@keeco/components/basic';
import type { MemoryScopeView } from '@keeco/contracts';
import { apiCommand } from '@keeco/shared/api/client';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { projectMessage } from './errors';

type Preview = {
  records: {
    scope: { kind: string; id: string };
    revision: number;
    disposition: string;
    text: string | null;
    private: boolean;
  }[];
};
export function MemoryRecallPreview({ scopes }: { scopes: MemoryScopeView[] }) {
  const signal = useSurfaceSignal();
  const questionId = useId();
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  function close() {
    request.current?.abort();
    request.current = null;
    setOpen(false);
    setBusy(false);
    setPreview(undefined);
    setError('');
  }
  async function run() {
    if (request.current || !query.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    setBusy(true);
    setError('');
    setPreview(undefined);
    try {
      const result = await apiCommand<Preview>(
        '/api/v1/memory/recall-preview',
        {
          query,
          scopes: scopes.slice(0, 32).map(({ kind, id }) => ({ kind, id })),
          maxBytes: 16384
        },
        { signal: requestSignal }
      );
      if (!requestSignal.aborted) setPreview(result);
    } catch (cause) {
      if (!requestSignal.aborted) setError(projectMessage(cause));
    } finally {
      if (request.current === controller) {
        setBusy(false);
        request.current = null;
      }
    }
  }
  const labels: Record<string, string> = {
    selected: '会使用',
    budget: '本次内容过多，未使用',
    policy: '本次不使用',
    disabled: '已停用或为空'
  };
  return (
    <>
      <Button
        type="link"
        icon={<Eye size={16} />}
        disabled={!scopes.length}
        onClick={() => setOpen(true)}
      >
        {interfaceCopy('使用预览')}
      </Button>
      <Modal
        open={open}
        title={interfaceCopy('记忆使用预览')}
        overlaySize="standard"
        footer={null}
        onCancel={close}
      >
        <form
          className="memory-recall-form"
          onSubmit={(event) => {
            event.preventDefault();
            void run();
          }}
        >
          <p className="memory-recall-hint">{scopes.map((scope) => scope.label).join(' · ')}</p>
          <label htmlFor={questionId}>{interfaceCopy('想问什么？')}</label>
          <div className="memory-recall-controls">
            <Input
              autoFocus
              maxLength={8192}
              id={questionId}
              placeholder={interfaceCopy('例如：帮我准备下周的工作计划')}
              aria-label={interfaceCopy('预览问题')}
              value={query}
              disabled={busy}
              onChange={(e) => {
                setQuery(e.target.value);
                setPreview(undefined);
                setError('');
              }}
            />
            <Button type="primary" htmlType="submit" loading={busy} disabled={!query.trim()}>
              {interfaceCopy('预览')}
            </Button>
          </div>
          <p className="memory-recall-hint">
            {interfaceCopy(
              '查看回答这个问题时可能使用的记忆。实际使用情况会随会话内容和权限变化。'
            )}
          </p>
        </form>
        {error ? (
          <StatusNotice as="p" tone="error" role="alert">
            {error}
          </StatusNotice>
        ) : null}
        {preview?.records.map((r) => (
          <section className="memory-recall-result" key={`${r.scope.kind}:${r.scope.id}`}>
            <h2>{scopes.find((s) => s.kind === r.scope.kind && s.id === r.scope.id)?.label}</h2>
            <p>
              {interfaceCopy(labels[r.disposition] ?? '本次不使用')}
              {r.private ? ` · ${interfaceCopy('私密')}` : ''}
            </p>
            {r.text !== null ? <div className="memory-recall-content">{r.text}</div> : null}
          </section>
        ))}
        {preview && !preview.records.length && (
          <ContentState title={interfaceCopy('没有可用于这个问题的记忆')} />
        )}
      </Modal>
    </>
  );
}
