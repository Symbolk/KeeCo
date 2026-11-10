import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useFileReadOnlyPresentation } from '@keeco/shared/hooks/useFileReadOnlyPresentation';
import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Button, Select } from '@keeco/components/basic';
import type { MemoryScope, MemoryScopeView, SaveProjectMemory } from '@keeco/contracts';
import { useMemoryTransport } from './transport';
import { ContentState } from '@keeco/components/basic/ContentState';
import type { MemoryUIHost } from './host';
import { scopedMemorySections } from './sections';
import { MemoryDocument } from './MemoryDocument';
import './MemoryPage.css';
import { MemoryRecallPreview } from './MemoryRecallPreview';

function ScopedDocument({ scope }: { scope: MemoryScopeView }) {
  const { scopedMemoryApi } = useMemoryTransport();
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { kind, id } = scope;
  const readOnly = useFileReadOnlyPresentation();
  const read = useCallback(() => scopedMemoryApi.read({ kind, id }), [kind, id, scopedMemoryApi]);
  const write = useCallback(
    (input: SaveProjectMemory & { private: boolean }) =>
      scopedMemoryApi.save({ ...input, scope: { kind, id } }),
    [kind, id, scopedMemoryApi]
  );
  return (
    <MemoryDocument
      standalone
      labelVisible={false}
      actions={<MemoryRecallPreview scopes={[scope]} />}
      label={scopedMemorySections.find((item) => item.value === kind)!.label}
      readOnlyPresentation={readOnly}
      active={scope.writable && !readOnly}
      scope={scope}
      read={read}
      write={write}
    />
  );
}
export default function MemoryPage({ Frame: ResourceExplorer }: MemoryUIHost) {
  const { scopedMemoryApi } = useMemoryTransport();
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [params, setParams] = useSearchParams();
  const requested = params.get('section');
  const section: MemoryScope = scopedMemorySections.some((item) => item.value === requested)
    ? (requested as MemoryScope)
    : 'personal';
  const scopeId = params.get('scope') ?? '';
  const setScopeId = (id: string) => setParams({ section, scope: id });
  const scopes = useQuery({ queryKey: ['memory-scopes'], queryFn: scopedMemoryApi.scopes });
  const sections = scopedMemorySections.filter(
    (item) =>
      item.value === 'personal' ||
      item.value === section ||
      scopes.data?.some((scope) => scope.kind === item.value)
  );
  const options = scopes.data?.filter((item) => item.kind === section) ?? [];
  const scope = options.find((item) => item.id === scopeId) ?? options[0];
  return (
    <ResourceExplorer
      title={interfaceCopy('记忆')}
      section={section}
      sections={sections}
      showNavigation={sections.length > 1}
      onChange={(next) => {
        setParams({ section: next });
      }}
      footer={scope && !scope.writable ? <span>{interfaceCopy('只读')}</span> : null}
    >
      <div className="scoped-memory">
        <header className="scoped-memory-heading">
          {options.length > 0 &&
            (['team', 'agent', 'project'].includes(section) || options.length > 1) && (
              <Select
                aria-label={
                  section === 'project' ? interfaceCopy('所属项目') : interfaceCopy('所属范围')
                }
                value={scope?.id}
                options={options.map((item) => ({ value: item.id, label: item.label }))}
                onChange={setScopeId}
              />
            )}
        </header>
        {scopes.isLoading ? (
          <ContentState layout="fill" busy title={interfaceCopy('正在读取记忆')} />
        ) : scopes.isError ? (
          <ContentState
            layout="fill"
            tone="error"
            title={interfaceCopy('记忆范围读取失败')}
            actions={
              <Button type="text" onClick={() => void scopes.refetch()}>
                {interfaceCopy('重试')}
              </Button>
            }
          />
        ) : !scope ? (
          <ContentState
            layout="fill"
            title={
              section === 'team'
                ? interfaceCopy('尚未加入团队')
                : section === 'agent'
                  ? interfaceCopy('暂无智能体')
                  : section === 'project'
                    ? interfaceCopy('暂无项目')
                    : interfaceCopy('暂无记忆')
            }
          />
        ) : (
          <ScopedDocument key={`${scope.kind}:${scope.id}`} scope={scope} />
        )}
      </div>
    </ResourceExplorer>
  );
}
