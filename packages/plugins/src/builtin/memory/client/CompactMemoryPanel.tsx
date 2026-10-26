import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useAuth } from '@keeco/shared/auth';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useMemoryTransport } from './transport';
import { scopedMemorySections } from './sections';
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
  const [section, setSection] = useState<'global' | 'team' | 'personal' | 'agent' | 'project'>(
    'personal'
  );
  const scopes = useQuery({
    queryKey: ['memory-scopes'],
    queryFn: scopedMemoryApi.scopes,
    enabled: signedIn
  });
  const scope = scopes.data?.find((item) => item.kind === section);
  const records = useQuery({
    queryKey: ['memory-document', section, scope?.id],
    queryFn: () => scopedMemoryApi.read(scope!),
    enabled: signedIn && Boolean(scope)
  });
  const href = '/memory/personal?section=' + section;
  useEffect(() => onLocationChange(href), [href, onLocationChange]);
  return (
    <ResourceExplorer
      compact
      title={interfaceCopy('记忆')}
      section={section}
      sections={scopedMemorySections}
      onChange={setSection}
      footer={<Link to={href}>{interfaceCopy('管理记忆')}</Link>}
    >
      <QueryMessage
        signedIn={signedIn}
        loading={scopes.isLoading || records.isFetching}
        error={scopes.error ?? records.error}
        retry={() => {
          void scopes.refetch();
          void records.refetch();
        }}
        count={records.data?.memory.text ? 1 : 0}
        empty={interfaceCopy('暂无记忆')}
        emptyDescription=""
      >
        <div className="compact-memory-preview">
          <p style={{ whiteSpace: 'pre-wrap' }}>{records.data?.memory.text}</p>
        </div>
      </QueryMessage>
    </ResourceExplorer>
  );
}
