import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { SessionItemView } from '../session/types';
import { describeApprovalResult } from './approvalPresentation';
import { ApprovalReceipt } from './ApprovalReceipt';

export function ApprovalResult({
  item,
  items
}: {
  item: SessionItemView;
  items: readonly SessionItemView[];
}) {
  useInterfaceLanguage();
  const result = describeApprovalResult(item, items);
  return result ? <ApprovalReceipt label={interfaceCopy('授权结果')} {...result} /> : null;
}
