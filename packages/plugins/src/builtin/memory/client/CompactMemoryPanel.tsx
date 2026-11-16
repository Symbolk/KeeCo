import { useState, useEffect, useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ViewTabs } from '@keeco/components/basic/ViewTabs';
import type { MemoryScope } from '@keeco/contracts';
import { Select } from '@keeco/components/basic';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Link } from 'react-router-dom';
import { useAuth } from '@keeco/shared/auth';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useMemoryTransport } from './transport';
import { memoryScopeHref, scopedMemorySections } from './sections';
import type { MemoryUIHost } from './host';
export function CompactMemoryPanel({
  Frame: ResourceExplorer,
  QueryMessage,
  onLocationChange
}: MemoryUIHost & {
  onLocationChange: (href: string) => void;
}) {
  useInterfaceLanguage();
  const { scopedMemoryApi } = useMemoryTransport();
  const signedIn = useAuth().status === 'authenticated';
  const [section, setSection] = useState<MemoryScope>('personal');
  const id = useId();
  function selectKind(value: MemoryScope) {
    setSection(value);
    setSelectedId('');
  }
  const scopes = useQuery({
    queryKey: ['memory-scopes'],
    queryFn: scopedMemoryApi.scopes,
    enabled: signedIn
  });
  const [selectedId, setSelectedId] = useState('');
  const sections = scopedMemorySections.filter((item) =>
    scopes.data?.some((scope) => scope.kind === item.value)
  );
  const kind = sections.some((item) => item.value === section)
    ? section
    : (sections[0]?.value ?? 'personal');
  const choices = (scopes.data ?? []).filter((item) => item.kind === kind);
  const scope = selectedId ? choices.find((item) => item.id === selectedId) : choices[0];
  const records = useQuery({
    queryKey: ['memory-document', kind, scope?.id],
    queryFn: () => scopedMemoryApi.read(scope!),
    enabled: signedIn && Boolean(scope)
  });
  const href = memoryScopeHref(kind, scope?.id ?? selectedId);
  useEffect(() => onLocationChange(href), [href, onLocationChange]);
  return (
    <ResourceExplorer
      compact
      title={interfaceCopy('记忆')}
      section={kind}
      sections={sections}
      showNavigation={false}
      onChange={selectKind}
      footer={<Link to={href}>{interfaceCopy('管理记忆')}</Link>}
    >
      {sections.length > 1 && (
        <ViewTabs
          appearance="segmented"
          id={id}
          value={kind}
          panelId={id + '-panel'}
          label={interfaceCopy('记忆范围')}
          items={sections.map((s) => ({ key: s.value, label: s.label }))}
          onChange={selectKind}
        />
      )}
      <div
        className="compact-memory-content"
        id={id + '-panel'}
        role={sections.length > 1 ? 'tabpanel' : undefined}
        aria-labelledby={sections.length > 1 ? id + '-' + kind + '-tab' : undefined}
      >
        {(choices.length > 1 || (!scope && choices.length > 0)) && (
          <Select
            aria-label={interfaceCopy(kind === 'project' ? '所属项目' : '所属范围')}
            value={scope?.id}
            options={choices.map((item) => ({ value: item.id, label: item.label }))}
            onChange={setSelectedId}
          />
        )}
        <QueryMessage
          signedIn={signedIn}
          loading={scopes.isLoading || records.isFetching}
          error={scopes.error ?? records.error}
          retry={() => {
            void scopes.refetch();
            if (scope) void records.refetch();
          }}
          count={records.data?.memory.text.trim() ? 1 : 0}
          empty={interfaceCopy(selectedId && !scope ? '当前记忆范围不可用' : '暂无记忆')}
          emptyDescription=""
        >
          <div className="compact-memory-preview">
            {scope && <strong>{scope.label}</strong>}
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{ img: ({ alt }) => alt ?? null }}
              skipHtml
            >
              {records.data?.memory.text}
            </ReactMarkdown>
          </div>
        </QueryMessage>
      </div>
    </ResourceExplorer>
  );
}
