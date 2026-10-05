import { Children, isValidElement, useState, type ReactNode } from 'react';

/** Keep code literal and copy the exact source, with an honest clipboard failure. */
export default function SessionCodeBlock({ children }: { children?: ReactNode }) {
  const [copyState, setCopyState] = useState('复制');
  const child = Children.toArray(children)[0];
  const props = isValidElement<{ className?: string; children?: ReactNode }>(child)
    ? child.props
    : undefined;
  const text = typeof props?.children === 'string' ? props.children : undefined;
  const language = props?.className?.match(/language-([^\s]+)/)?.[1] ?? '代码';
  return (
    <div className="sess-code-block">
      <div className="sess-code-head">
        <span>{language}</span>
        {text !== undefined ? (
          <button
            type="button"
            aria-label="复制代码"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(text);
                setCopyState('已复制');
              } catch {
                setCopyState('复制失败，请手动选择');
              }
            }}
          >
            {copyState}
          </button>
        ) : null}
      </div>
      <pre>{children}</pre>
    </div>
  );
}
