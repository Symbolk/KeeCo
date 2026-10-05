/** Result-first layout adapted from ZCode renderers/mcp.tsx. */
import { useState } from 'react';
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
export default function ToolResult({ text, error = false }: { text: string; error?: boolean }) {
  const [wrap, setWrap] = useState(true);
  const [copied, setCopied] = useState('复制结果');
  if (error)
    return (
      <section aria-label="错误" className="sess-zcode-error">
        <p>{text}</p>
      </section>
    );
  if (isCompactResult(text))
    return (
      <section aria-label="结果" className="sess-zcode-compact">
        {text.trim()}
      </section>
    );
  return (
    <section aria-label="结果" className="sess-zcode-result">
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
      <pre data-wrap={wrap}>{text}</pre>
    </section>
  );
}
