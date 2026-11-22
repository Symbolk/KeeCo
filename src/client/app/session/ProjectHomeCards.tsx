import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import type { ReactNode } from 'react';
import type { ProjectView } from '@keeco/contracts';
import { Button, Card, SystemCard } from '@keeco/components/basic';
import { ArrowUpRight } from 'lucide-react';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { ProjectFolderSettings } from './ProjectFolderSettings';

export function ProjectHomeCards({
  project,
  sessions,
  loading,
  error,
  onRetry,
  onChanged,
  onOpen,
  onCompose,
  contribution
}: {
  project: ProjectView;
  sessions: ReactNode;
  loading: boolean;
  error: string;
  onRetry: () => void;
  onChanged: (project: ProjectView) => void;
  onOpen: (view: string) => void;
  onCompose: () => void;
  contribution?: { key: string; label: string };
}) {
  return (
    <div className="sess-project-home-cards">
      <SystemCard
        className="sess-project-home-sessions"
        title={interfaceCopy('会话')}
        icon={<spectrumIcons.chat size={24} aria-hidden />}
        action={
          <Button type="text" onClick={() => onOpen('sessions')} data-project-entry="sessions">
            {interfaceCopy('查看全部会话')}
          </Button>
        }
        footer={
          <Button type="text" disabled={project.lifecycle !== 'active'} onClick={onCompose}>
            {interfaceCopy('新建会话')}
          </Button>
        }
      >
        {loading ? (
          <StatusNotice as="p" tone="info" role="status" className="sess-muted">
            {interfaceCopy('读取会话…')}
          </StatusNotice>
        ) : null}
        {error ? (
          <StatusNotice as="p" tone="error" role="alert">
            {error}
            <Button type="text" onClick={onRetry}>
              {interfaceCopy('重试')}
            </Button>
          </StatusNotice>
        ) : null}
        <div className="sess-project-sessions">{sessions}</div>
      </SystemCard>
      <SystemCard
        title={interfaceCopy('文件')}
        icon={<spectrumIcons.folder size={24} aria-hidden />}
      >
        <ProjectFolderSettings
          key={project.id}
          project={project}
          compact
          onChanged={onChanged}
          onBrowse={() => onOpen('files')}
        />
      </SystemCard>
      <div className="sess-project-home-shortcuts">
        {[
          {
            key: 'templates',
            label: interfaceCopy('项目模板库'),
            icon: <spectrumIcons.office size={24} aria-hidden />
          },
          {
            key: 'memory',
            label: interfaceCopy('记忆'),
            icon: <spectrumIcons.memory size={24} aria-hidden />
          },
          {
            key: 'highlights',
            label: interfaceCopy('收藏夹'),
            icon: <spectrumIcons.favorite size={24} aria-hidden />
          },
          {
            key: 'settings',
            label: interfaceCopy('项目设置'),
            icon: <spectrumIcons.settings size={24} aria-hidden />
          },
          ...(contribution
            ? [{ ...contribution, icon: <spectrumIcons.chat size={24} aria-hidden /> }]
            : [])
        ].map(({ key, label, icon }) => (
          <Card key={key} bodySpacing="none">
            <Button
              type="text"
              className="sess-project-home-entry"
              data-project-entry={key}
              onClick={() => onOpen(key)}
            >
              {icon}
              <span>{label}</span>
              <ArrowUpRight size={16} aria-hidden />
            </Button>
          </Card>
        ))}
      </div>
    </div>
  );
}
