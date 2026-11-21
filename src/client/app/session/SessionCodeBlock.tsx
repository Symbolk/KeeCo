import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { DiagramBlock, isDiagramFenceLanguage } from '@keeco/plugins/builtin/sessions/client';
import { CopyButton } from '@keeco/components/basic/Controls';
import { Children, isValidElement, useState, type ReactNode } from 'react';

/** Keep code literal and copy the exact source, with an honest clipboard failure. */
export default function SessionCodeBlock({
  children,
  renderDiagrams = true
}: {
  children?: ReactNode;
  renderDiagrams?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [copyState, setCopyState] = useState('复制');
  const child = Children.toArray(children)[0];
  const props = isValidElement<{ className?: string; children?: ReactNode }>(child)
    ? child.props
    : undefined;
  const text = typeof props?.children === 'string' ? props.children : undefined;
  const language = props?.className?.match(/language-([^\s]+)/)?.[1] ?? '代码';
  if (renderDiagrams && text !== undefined && isDiagramFenceLanguage(language))
    return (
      <div className="agent-message-content">
        <DiagramBlock code={text.replace(/\n$/, '')} language={language} />
      </div>
    );
  return (
    <div className="sess-code-block">
      <div className="sess-code-head">
        <span>{language}</span>
        {text !== undefined ? (
          <CopyButton
            value={text}
            htmlType="button"
            aria-label={interfaceCopy('复制代码')}
            onCopied={() => setCopyState('复制')}
            onCopyError={() => setCopyState('复制失败，请手动选择')}
          >
            {copyState}
          </CopyButton>
        ) : null}
      </div>
      <pre>{children}</pre>
    </div>
  );
}
