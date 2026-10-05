/** Result-first layout adapted from ZCode renderers/mcp.tsx. */
import { useLayoutEffect, useRef, useState } from 'react';
import { Modal } from 'antd';
export function isCompactResult(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 160 || trimmed.includes('\n')) return false;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed);
      return false;
    } catch {
      /* Literal non-JSON text remains text. */
    }
  }
  return true;
}
export default function ToolResult({
  text,
  error = false,
  label = '结果'
}: {
  text: string;
  error?: boolean;
  label?: string;
}) {
  const [wrap, setWrap] = useState(true);
  const [copied, setCopied] = useState('复制结果');
  const [fullText, setFullText] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const preview = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    const node = preview.current;
    if (!node) return;
    const measure = () => setOverflowing(node.scrollHeight > node.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [text, wrap]);
  if (error)
    return (
      <section aria-label="错误" className="sess-zcode-error">
        <p>{text}</p>
      </section>
    );
  if (isCompactResult(text))
    return (
      <section aria-label={label} className="sess-zcode-compact">
        {text.trim()}
      </section>
    );
  return (
    <section aria-label={label} className="sess-zcode-result">
      <div className="sess-zcode-result-head">
        <div>
          <button
            type="button"
            aria-label="切换结果换行"
            aria-pressed={wrap}
            onClick={() => setWrap(!wrap)}
          >
            换行
          </button>
          <button
            type="button"
            aria-label="复制结果"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(text);
                setCopied('已复制');
              } catch {
                setCopied('复制失败，请手动选择');
              }
            }}
          >
            {copied}
          </button>
        </div>
      </div>
      <div className="sess-result-preview" data-overflow={overflowing || undefined}>
        <pre ref={preview} data-wrap={wrap}>
          {text}
        </pre>
      </div>
      <button type="button" className="sess-result-fulltext" onClick={() => setFullText(true)}>
        查看全文
      </button>
      <Modal
        title={label === '文档内容' ? '文档全文' : '完整结果'}
        open={fullText}
        onCancel={() => setFullText(false)}
        footer={null}
        width="min(960px, calc(100vw - 24px))"
        className="sess-result-dialog"
        destroyOnHidden
      >
        <pre data-wrap={wrap}>{text}</pre>
      </Modal>
    </section>
  );
}
