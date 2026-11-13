import { Disclosure } from '@keeco/components/basic/Disclosure';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { ReactNode } from 'react';
import './InteractionCards.css';

/** Durable permission decisions retain their authorization details. */
export function ApprovalReceipt({
  title,
  result,
  submittedBy,
  status,
  label
}: {
  title: ReactNode;
  result: ReactNode;
  submittedBy?: string;
  status: string;
  label: string;
}) {
  useInterfaceLanguage();
  return (
    <Disclosure className="sess-approval-history" data-status={status} aria-label={label}>
      <Disclosure.Summary>
        <span className="sess-approval-history-title">{title}</span>
        <span className="sess-approval-history-status">{result}</span>
      </Disclosure.Summary>
      <div className="sess-approval-history-detail">
        {interfaceCopy('授权')}
        {submittedBy && <p>{interfaceCopy('提交人：{{v0}}', { v0: submittedBy })}</p>}
      </div>
    </Disclosure>
  );
}
