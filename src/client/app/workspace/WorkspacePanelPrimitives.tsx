import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { FileTypeIcon } from '@keeco/components/advanced/fileExplorer/FileTypeIcon';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ChevronRight, type LucideIcon } from 'lucide-react';
import { useAuthChallenge } from '@keeco/shared/auth/authChallengeContext';
export function QueryMessage({
  signedIn,
  loading,
  error,
  empty,
  emptyDescription = interfaceCopy('开始一个任务，文件与成果会保存在工作空间中。'),
  children,
  count,
  retry
}: {
  signedIn: boolean;
  loading: boolean;
  error: unknown;
  empty: string;
  emptyDescription?: string;
  children: ReactNode;
  count: number;
  retry: () => unknown;
}) {
  useInterfaceLanguage();
  const { requestLogin } = useAuthChallenge();
  if (!signedIn)
    return (
      <div className="os-empty">
        <span>{interfaceCopy('登录后，工作在这里接续')}</span>
        <ControlButton onClick={() => requestLogin('manual')}>
          {interfaceCopy('登录 KeeCo ')}
          <ArrowRight size={14} />
        </ControlButton>
      </div>
    );
  if (loading)
    return (
      <StatusNotice as="div" tone="loading" className="os-loading" role="status">
        {interfaceCopy('正在加载…')}
        <i />
        <i />
        <i />
      </StatusNotice>
    );
  if (error)
    return (
      <StatusNotice as="div" tone="warning" className="os-empty" role="status">
        <span>{interfaceCopy('暂时无法加载')}</span>
        <ControlButton onClick={() => void retry()}>{interfaceCopy('重新加载')}</ControlButton>
      </StatusNotice>
    );
  if (!count)
    return (
      <div className="os-empty">
        <span>{empty}</span>
        <small>{emptyDescription}</small>
      </div>
    );
  return children;
}

export function WidgetSections<T extends string>({
  label,
  value,
  options,
  onChange,
  className
}: {
  label: string;
  value: T;
  options: { value: T; label: string; icon?: LucideIcon }[];
  onChange: (value: T) => void;
  className: string;
}) {
  useInterfaceLanguage();
  return (
    <nav aria-label={label} className={`${className} tm-option-switch`}>
      {options.map(({ value: key, label: name, icon: Icon }) => (
        <ControlButton
          htmlType="button"
          key={key}
          aria-pressed={value === key}
          onClick={() => onChange(key)}
        >
          {Icon && <Icon size={24} aria-hidden="true" />}
          {name}
        </ControlButton>
      ))}
    </nav>
  );
}

export function WidgetResourceList({
  signedIn,
  query,
  items,
  empty
}: {
  signedIn: boolean;
  query: { isLoading: boolean; error: unknown; refetch: () => unknown };
  items: { id: string; title: string; description?: string; to: string }[];
  empty: string;
}) {
  useInterfaceLanguage();
  return (
    <QueryMessage
      signedIn={signedIn}
      loading={query.isLoading}
      error={query.error}
      count={items.length}
      retry={query.refetch}
      empty={empty}
    >
      <ul className="os-row-list">
        {items.map((item) => (
          <li key={item.id}>
            <Link to={item.to}>
              <FileTypeIcon name={item.title} size={24} />
              <span>
                <strong>{item.title}</strong>
                {item.description && <small>{item.description}</small>}
              </span>
              <ChevronRight size={14} aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </QueryMessage>
  );
}
