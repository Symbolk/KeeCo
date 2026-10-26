import { useSurfaceSignal } from '@keeco/shared/pluginUI';
import { useState } from 'react';
import { Button, Input, Modal } from '@keeco/components/basic';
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
    selected: '已选入',
    budget: '超出预览容量',
    policy: '本次未选入',
    disabled: '已停用或为空'
  };
  return (
    <>
      <Button type="text" disabled={!scopes.length} onClick={() => setOpen(true)}>
        {interfaceCopy('召回预览')}
      </Button>
      <Modal
        open={open}
        title={interfaceCopy('召回预览')}
        overlaySize="wide"
        footer={null}
        onCancel={() => {
          if (!busy) setOpen(false);
        }}
        closable={!busy}
        mask={{ closable: !busy }}
        keyboard={!busy}
      >
        <Input
          aria-label={interfaceCopy('预览问题')}
          value={query}
          disabled={busy}
          onChange={(e) => {
            setQuery(e.target.value);
            setPreview(undefined);
          }}
        />
        <Button type="text" loading={busy} onClick={() => void run()}>
          {interfaceCopy('预览')}
        </Button>
        <p>
          {interfaceCopy(
            '预览当前所选范围，容量为 16 KB。实际任务还会校验会话、资源授权和上下文容量。'
          )}
        </p>
        {error ? <p role="alert">{error}</p> : null}
        {preview?.records.map((r) => (
          <section key={`${r.scope.kind}:${r.scope.id}`}>
            <h2>
              {scopes.find((s) => s.kind === r.scope.kind && s.id === r.scope.id)?.label} · #
              {r.revision}
            </h2>
            <p>
              {interfaceCopy(labels[r.disposition] ?? r.disposition)}
              {r.private ? ` · ${interfaceCopy('私密')}` : ''}
            </p>
            {r.text !== null ? (
              <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{r.text}</pre>
            ) : null}
          </section>
        ))}
      </Modal>
    </>
  );
}
