import { LoaderCircle } from 'lucide-react';
import './CollaborationHistoryLoadingBar.css';

export function CollaborationHistoryLoadingBar() {
  return (
    <div className="collaboration-history-loading" role="status" aria-label="会话历史加载中">
      <LoaderCircle className="collaboration-history-loading-spin" size={14} aria-hidden />
      会话历史加载中...
    </div>
  );
}
