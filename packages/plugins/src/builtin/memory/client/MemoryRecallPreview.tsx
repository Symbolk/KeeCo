import './MemoryRecallPreview.css';
import { useSurfaceSignal } from '@keeco/shared/pluginUI/index';
import { useId, useState } from 'react';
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
  async function run() {
    if (busy) return;
    setBusy(true);
    setError('');
    setPreview(undefined);
    try {
      setPreview(
        await apiCommand<Preview>(
          '/api/v1/memory/recall-preview',
          {
            query,
            scopes: scopes.slice(0, 32).map(({ kind, id }) => ({ kind, id })),
            maxBytes: 16384
          },
          { signal }
        )
      );
    } catch (cause) {
      setError(projectMessage(cause));
    } finally {
      setBusy(false);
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
      <Button type="text" disabled={!scopes.length} onClick={() => setOpen(true)}>
        {interfaceCopy('记忆使用预览')}
      </Button>
      <Modal
        open={open}
        title={interfaceCopy('记忆使用预览')}
        overlaySize="standard"
        footer={null}
        onCancel={() => {
          if (!busy) setOpen(false);
        }}
        closable={!busy}
        mask={{ closable: !busy }}
        keyboard={!busy}
      >
        <form
          className="memory-recall-form"
          onSubmit={(event) => {
            event.preventDefault();
            void run();
          }}
        >
          <label htmlFor={questionId}>{interfaceCopy('想问什么？')}</label>
          <div className="memory-recall-controls">
            <Input
              id={questionId}
              placeholder={interfaceCopy('例如：帮我准备下周的工作计划')}
              aria-label={interfaceCopy('预览问题')}
              value={query}
              disabled={busy}
              onChange={(e) => {
                setQuery(e.target.value);
                setPreview(undefined);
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
        {error ? <p role="alert">{error}</p> : null}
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
