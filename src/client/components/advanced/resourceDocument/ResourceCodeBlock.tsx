import { memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import Prism from '../../../shared/agent/prismRuntime';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-yaml';

function tokensToElements(tokens: string | Prism.Token | Array<string | Prism.Token>): ReactNode {
  if (typeof tokens === 'string') return tokens;
  if (Array.isArray(tokens))
    return tokens.map((token, index) => <span key={index}>{tokensToElements(token)}</span>);
  return <span className={`token ${tokens.type}`}>{tokensToElements(tokens.content)}</span>;
}

export const ResourceCodeBlock = memo(function ResourceCodeBlock({
  code,
  language,
  title
}: {
  code: string;
  language: string;
  title?: string;
}) {
  const [copyState, setCopyState] = useState<'idle' | 'done' | 'failed'>('idle');
  useEffect(() => {
    setCopyState('idle');
  }, [code]);
  const highlighted = useMemo(() => {
    const aliases: Record<string, string> = {
      js: 'javascript',
      ts: 'typescript',
      sh: 'bash',
      yml: 'yaml',
      py: 'python'
    };
    const grammar = Prism.languages[aliases[language] ?? language];
    // Avoid expensive tokenization of large logs or generated files; keep every byte readable/copyable.
    return grammar && code.length <= 20_000
      ? tokensToElements(Prism.tokenize(code, grammar))
      : code;
  }, [code, language]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyState('done');
    } catch {
      setCopyState('failed');
    }
  }
  return (
    <div className="codeBlockContainer">
      {title && <div className="codeBlockTitle">{title}</div>}
      <div className="codeBlockContent">
        <pre className="codeBlock" tabIndex={0}>
          <code className="codeBlockLines">{highlighted}</code>
        </pre>
        <button
          type="button"
          className="resource-document-copy"
          onClick={() => void copy()}
          aria-label={copyState === 'done' ? '代码已复制' : '复制代码'}
          title="复制代码"
        >
          {copyState === 'done' ? <Check size={16} /> : <Copy size={16} />}
        </button>
      </div>
      {copyState === 'failed' && <p role="status">复制失败，请选中代码后复制。</p>}
    </div>
  );
});
