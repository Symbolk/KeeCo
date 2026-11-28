import { LoadingLogo } from '@keeco/components/basic/LoadingLogo';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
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
      <LoadingLogo size={14} aria-hidden />
      {interfaceCopy('会话历史加载中...')}
    </div>
  );
}
