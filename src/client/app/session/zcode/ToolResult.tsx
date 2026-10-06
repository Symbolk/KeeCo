/** Tool output stays in the expanded timeline row, including long content. */
import { useState, type ReactNode } from 'react';

export function isCompactResult(value: string): boolean {
  const trimmed = value.trim();
  return !!trimmed && trimmed.length <= 160 && !trimmed.includes('\n') && !/^[{[]/.test(trimmed);
}

function safeLink(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch {
    /* A returned string is not necessarily a URL. */
  }
}

function TextResult({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 800;
  return (
    <div className="sess-tool-text">
      <span>{long && !expanded ? `${text.slice(0, 800)}…` : text}</span>
      {long ? (
        <button
          type="button"
          className="sess-tool-expand"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? '收起内容' : '展开全文'}
        </button>
      ) : null}
    </div>
  );
}

const labels: Record<string, string> = {
  query: '搜索词',
  title: '标题',
  url: '来源',
  content: '内容',
  text: '正文',
  snippet: '摘要',
  description: '说明',
  results: '结果',
  items: '结果',
  name: '名称',
  sourceName: '文件名',
  version: '版本',
  format: '格式',
  total: '数量',
  count: '数量',
  truncated: '内容已截断',
  status: '状态',
  message: '说明',
  error: '错误',
  changed: '已更新',
  metadata: '内容信息'
};

function ResultValue({ value }: { value: unknown }): ReactNode {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const url = safeLink(value);
    return url ? (
      <a href={url} target="_blank" rel="noreferrer">
        {value}
      </a>
    ) : (
      <TextResult text={value} />
    );
  }
  if (Array.isArray(value))
    return value.map((entry, index) => (
      <div className="sess-tool-result-line" key={index}>
        <ResultValue value={entry} />
      </div>
    ));
  if (typeof value === 'object') {
    const fields = value as Record<string, unknown>;
    const url = safeLink(fields.url ?? fields.link);
    const title = fields.title ?? fields.name;
    return (
      <>
        {url ? (
          <a className="sess-tool-source" href={url} target="_blank" rel="noreferrer">
            {typeof title === 'string' ? title : url}
          </a>
        ) : null}
        {Object.entries(fields)
          .filter(([key]) => !url || !['url', 'link', 'title', 'name'].includes(key))
          .map(([key, entry]) => (
            <div className="sess-tool-result-line" key={key}>
              {!['results', 'items', 'content', 'text', 'snippet', 'description'].includes(key) ? (
                <span className="sess-tool-field">{labels[key] ?? key}： </span>
              ) : null}
              <ResultValue value={entry} />
            </div>
          ))}
      </>
    );
  }
  return <span>{String(value)}</span>;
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
  let value: unknown = text;
  try {
    value = JSON.parse(text);
  } catch {
    /* Plain returned prose. */
  }
  return (
    <section
      aria-label={error ? '错误' : label}
      className={error ? 'sess-zcode-error' : 'sess-tool-lines'}
    >
      <ResultValue value={value} />
    </section>
  );
}
