import type { ReactNode } from 'react';
import { Tabs } from '@keeco/components/basic';
import { useLocation, useNavigate } from 'react-router-dom';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import './ResourcesCenter.css';

const sections = [
  { key: 'files', label: '文件', href: '/files' },
  { key: 'results', label: '工作成果', href: '/files?section=results' },
  { key: 'meetings', label: '会议', href: '/files/meetings' },
  { key: 'sources', label: '已接入资料', href: '/files/sources' },
  { key: 'memory', label: '记忆', href: '/memory/personal' },
  { key: 'highlights', label: '收藏', href: '/highlights' }
];

export function ResourcesCenter({ children }: { children: ReactNode }) {
  useInterfaceLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const section =
    location.pathname === '/files/meetings'
      ? 'meetings'
      : location.pathname === '/files/sources'
        ? 'sources'
        : location.pathname.startsWith('/memory')
          ? 'memory'
          : location.pathname === '/highlights'
            ? 'highlights'
            : new URLSearchParams(location.search).get('section') === 'results'
              ? 'results'
              : 'files';
  return (
    <div className="resources-center">
      <Tabs
        aria-label={interfaceCopy('资料分类')}
        activeKey={section}
        items={sections.map((item) => ({ key: item.key, label: interfaceCopy(item.label) }))}
        onChange={(key) => {
          const next = sections.find((item) => item.key === key);
          if (next) navigate(next.href);
        }}
      />
      <div className="resources-center-content">{children}</div>
    </div>
  );
}
