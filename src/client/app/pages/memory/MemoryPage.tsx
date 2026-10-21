import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Button, Select } from '@keeco/components/basic';
import { Brain, Globe, Bot, Users, Folder } from 'lucide-react';
import type { MemoryScope, MemoryScopeView, SaveProjectMemory } from '@keeco/contracts';
import { scopedMemoryApi } from '../../../shared/api/scopedMemory';
import { ContentState } from '@keeco/components/basic/ContentState';
import { ResourceExplorer } from '../../workspace/ResourceExplorer';
import { MemoryDocument } from '../../session/MemoryDocument';
import './MemoryPage.css';

export const scopedMemorySections = [
  { value: 'global' as const, label: '全局记忆', icon: Globe },
  { value: 'team' as const, label: '团队记忆', icon: Users },
  { value: 'personal' as const, label: '个人记忆', icon: Brain },
  { value: 'agent' as const, label: '智能体记忆', icon: Bot },
  { value: 'project' as const, label: '项目记忆', icon: Folder }
];
function ScopedDocument({ scope }: { scope: MemoryScopeView }) {
  const { kind, id } = scope;
  const read = useCallback(() => scopedMemoryApi.read({ kind, id }), [kind, id]);
  const write = useCallback(
    (input: SaveProjectMemory & { private: boolean }) =>
      scopedMemoryApi.save({ ...input, scope: { kind, id } }),
    [kind, id]
  );
  return (
    <MemoryDocument
      standalone
      label={scopedMemorySections.find((item) => item.value === kind)!.label}
      active={scope.writable}
      read={read}
      write={write}
    />
  );
}
export default function MemoryPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('section');
  const section: MemoryScope = scopedMemorySections.some((item) => item.value === requested)
    ? (requested as MemoryScope)
    : 'personal';
  const [scopeId, setScopeId] = useState('');
  const scopes = useQuery({ queryKey: ['memory-scopes'], queryFn: scopedMemoryApi.scopes });
  const options = scopes.data?.filter((item) => item.kind === section) ?? [];
  const scope = options.find((item) => item.id === scopeId) ?? options[0];
  return (
    <ResourceExplorer
      title="记忆"
      section={section}
      sections={scopedMemorySections}
      onChange={(next) => {
        setScopeId('');
        setParams({ section: next });
      }}
      footer={scope && !scope.writable ? <span>只读</span> : null}
    >
      <div className="scoped-memory">
        <header className="scoped-memory-heading">
          {!scope && <h1>{scopedMemorySections.find((item) => item.value === section)?.label}</h1>}
          {options.length > 0 &&
            (['team', 'agent', 'project'].includes(section) || options.length > 1) && (
              <Select
                aria-label={section === 'project' ? '所属项目' : '所属范围'}
                value={scope?.id}
                options={options.map((item) => ({ value: item.id, label: item.label }))}
                onChange={setScopeId}
              />
            )}
        </header>
        {scopes.isLoading ? (
          <ContentState layout="fill" busy title="正在读取记忆" />
        ) : scopes.isError ? (
          <ContentState
            layout="fill"
            tone="error"
            title="记忆范围读取失败"
            actions={
              <Button type="text" onClick={() => void scopes.refetch()}>
                重试
              </Button>
            }
          />
        ) : !scope ? (
          <ContentState
            layout="fill"
            title={
              section === 'team'
                ? '尚未加入团队'
                : section === 'agent'
                  ? '暂无智能体'
                  : section === 'project'
                    ? '暂无项目'
                    : '暂无记忆'
            }
          />
        ) : (
          <ScopedDocument key={`${scope.kind}:${scope.id}`} scope={scope} />
        )}
      </div>
    </ResourceExplorer>
  );
}
