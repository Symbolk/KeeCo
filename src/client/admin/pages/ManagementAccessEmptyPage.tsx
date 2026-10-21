import { ContentState } from '@keeco/components/basic';
import { Link } from 'react-router-dom';

export default function ManagementAccessEmptyPage() {
  return (
    <ContentState
      layout="fill"
      title="当前身份暂无可用的平台管理功能"
      description="可返回桌面使用其他已授权功能。"
      actions={<Link to="/">返回桌面</Link>}
    />
  );
}
