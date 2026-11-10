import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
/** Results share one bounded scroll surface in the parent execution card. */
import type { ReactNode } from 'react';

function safeLink(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch {
    /* Not every result is a URL. */
  }
}

function resultContent(text: string): ReactNode {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return <pre>{text}</pre>;
  }
  // Search results remain useful links; arbitrary nested metadata stays compact JSON.
  const fields =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  if (
    Array.isArray(fields?.results) &&
    fields.results.every((entry) => entry && typeof entry === 'object' && safeLink(entry.url))
  ) {
    return fields.results.map((entry, index) => (
      <p className="sess-tool-search-result" key={index}>
        <a href={safeLink(entry.url)} target="_blank" rel="noreferrer">
          {typeof entry.title === 'string' ? entry.title : entry.url}
        </a>
        {typeof entry.snippet === 'string' ? <span>{entry.snippet}</span> : null}
      </p>
    ));
  }
  return <pre>{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre>;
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <section
      aria-label={error ? interfaceCopy('错误') : label}
      className="sess-tool-result"
      data-error={error || undefined}
    >
      {resultContent(text)}
    </section>
  );
}
