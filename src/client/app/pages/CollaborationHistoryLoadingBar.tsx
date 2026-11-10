import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { LoaderCircle } from 'lucide-react';
import './CollaborationHistoryLoadingBar.css';

export function CollaborationHistoryLoadingBar() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <div
      className="collaboration-history-loading"
      role="status"
      aria-label={interfaceCopy('会话历史加载中')}
    >
      <LoaderCircle className="collaboration-history-loading-spin" size={14} aria-hidden />
      {interfaceCopy('会话历史加载中...')}
    </div>
  );
}
