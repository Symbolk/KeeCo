import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { IconButton, copyTextToClipboard } from '../../basic';
import Prism from './prismRuntime';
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
      setCopyState((await copyTextToClipboard(code)) ? 'done' : 'failed');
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
        <IconButton
          className="resource-document-copy"
          onClick={() => void copy()}
          label={copyState === 'done' ? interfaceCopy('代码已复制') : interfaceCopy('复制代码')}
          title={interfaceCopy('复制代码')}
          icon={copyState === 'done' ? <Check size={16} /> : <Copy size={16} />}
        />
      </div>
      {copyState === 'failed' && (
        <StatusNotice as="p" tone="error" role="status">
          {interfaceCopy('复制失败，请选中代码后复制。')}
        </StatusNotice>
      )}
    </div>
  );
});
