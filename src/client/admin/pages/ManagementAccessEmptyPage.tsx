import { Button, Result } from '@keeco/components/basic';
import { Link } from 'react-router-dom';

export default function ManagementAccessEmptyPage() {
  return (
    <Result
      status="info"
      title="当前身份暂无可用的平台管理功能"
      subTitle="可返回桌面使用其他已授权功能。"
      extra={
        <Link to="/">
          <Button type="primary">返回桌面</Button>
        </Link>
      }
    />
  );
}
