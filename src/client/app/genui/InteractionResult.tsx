import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { ReactNode } from 'react';
import './InteractionCards.css';

/** Answers and permission decisions share the same two-level receipt. */
export function InteractionResult({
  kind,
  title,
  result,
  submittedBy,
  status,
  label
}: {
  kind: 'question' | 'approval';
  title: ReactNode;
  result: ReactNode;
  submittedBy?: string;
  status: string;
  label: string;
}) {
  useInterfaceLanguage();
  return (
    <section
      className={`sess-interaction-result sess-${kind}-receipt`}
      data-status={status}
      aria-label={label}
    >
      <header className="sess-interaction-result-head">
        <div className={`sess-interaction-result-title sess-${kind}-receipt-title`}>{title}</div>
        <span className="sess-interaction-kind">
          {kind === 'question' ? 'AskQuestion' : interfaceCopy('授权')}
        </span>
      </header>
      {result != null && (
        <p className={`sess-interaction-result-answer sess-${kind}-receipt-answer`}>{result}</p>
      )}
      {submittedBy && <small>{interfaceCopy('提交人：{{v0}}', { v0: submittedBy })}</small>}
    </section>
  );
}
