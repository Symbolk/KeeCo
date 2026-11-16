import './MemoryPage.css';
import { useCallback, useId } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Select } from '@keeco/components/basic';
import { ViewTabs } from '@keeco/components/basic/ViewTabs';
import { ContentState } from '@keeco/components/basic/ContentState';
import { GuestAccessEmpty } from '@keeco/components/advanced/auth/GuestAccess';
import type { SaveProjectMemory } from '@keeco/contracts';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useSignedIn } from '@keeco/shared/auth/useSignedIn';
import { useFileReadOnlyPresentation } from '@keeco/shared/hooks/useFileReadOnlyPresentation';
import { scopedMemoryApi } from '@keeco/plugins/builtin/memory/client/api/scopedMemory';
import { scopedMemorySections } from '@keeco/plugins/builtin/memory/client/sections';
import { MemoryDocument } from '@keeco/plugins/builtin/memory/client/MemoryDocument';
import { MemoryRecallPreview } from '@keeco/plugins/builtin/memory/client/MemoryRecallPreview';

export default function MemoryPage() {
  useInterfaceLanguage();
  const signedIn = useSignedIn();
  const readOnly = useFileReadOnlyPresentation();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const id = useId();
  const section =
    scopedMemorySections.find((item) => item.value === params.get('section'))?.value ?? 'personal';
  const scopeId = params.get('scope');
  const scopes = useQuery({
    queryKey: ['memory-scopes'],
    queryFn: ({ signal }) => scopedMemoryApi.scopes({ signal }),
    enabled: signedIn
  });
  const choices = (scopes.data ?? []).filter((item) => item.kind === section);
  // A stale concrete link must never open a different owner's document.
  const scope = scopeId ? choices.find((item) => item.id === scopeId) : choices[0];
  const kinds = scopedMemorySections.filter(
    (item) => item.value === section || scopes.data?.some((s) => s.kind === item.value)
  );
  const selectedId = scope?.id;
  const read = useCallback(
    () =>
      queryClient.fetchQuery({
        queryKey: ['memory-document', section, selectedId],
        staleTime: 0,
        queryFn: ({ signal }) =>
          scopedMemoryApi.read({ kind: section, id: selectedId! }, { signal })
      }),
    [queryClient, section, selectedId]
  );
  const write = useCallback(
    async (input: SaveProjectMemory & { private: boolean }) => {
      const result = await scopedMemoryApi.save({
        ...input,
        scope: { kind: section, id: selectedId! }
      });
      await queryClient.invalidateQueries({ queryKey: ['memory-document', section, selectedId] });
      return result;
    },
    [queryClient, section, selectedId]
  );
  const label = scopedMemorySections.find((item) => item.value === section)!.label;
  const empty = scopeId
    ? '当前记忆范围不可用'
    : {
        team: '尚未加入团队',
        agent: '暂无智能体',
        project: '暂无项目',
        personal: '暂无记忆',
        global: '暂无记忆'
      }[section];
  const showOwner = ['team', 'agent', 'project'].includes(section);
  const hasTabs = kinds.length > 1;

  return (
    <div className="materials-library memory-workspace">
      {!signedIn ? (
        <GuestAccessEmpty description={interfaceCopy('登录后查看记忆')} />
      ) : scopes.isError ? (
        <ContentState
          tone="error"
          title={interfaceCopy('记忆暂时无法加载，请刷新重试')}
          actions={<Button onClick={() => void scopes.refetch()}>{interfaceCopy('重试')}</Button>}
        />
      ) : scopes.isLoading ? (
        <ContentState busy title={interfaceCopy('正在读取记忆')} />
      ) : (
        <div className="memory-page-frame">
          {hasTabs && (
            <ViewTabs
              id={id}
              appearance="segmented"
              panelId={id + '-content'}
              label={interfaceCopy('记忆范围')}
              value={section}
              items={kinds.map((item) => ({
                key: item.value,
                label: (
                  <>
                    <item.glyph size={16} aria-hidden />
                    {item.label}
                  </>
                )
              }))}
              onChange={(next) => setParams({ section: next })}
            />
          )}
          <div
            id={id + '-content'}
            role={hasTabs ? 'tabpanel' : undefined}
            aria-labelledby={hasTabs ? id + '-' + section + '-tab' : undefined}
            className="memory-workspace-content"
          >
            {showOwner && choices.length > 0 && (
              <div className="memory-owner">
                <span>{interfaceCopy(section === 'project' ? '所属项目' : '所属范围')}</span>
                {choices.length > 1 || !scope ? (
                  <Select
                    className="memory-owner-select"
                    aria-label={interfaceCopy(section === 'project' ? '所属项目' : '所属范围')}
                    value={selectedId}
                    options={choices.map((item) => ({ value: item.id, label: item.label }))}
                    onChange={(next) => setParams({ section, scope: next })}
                  />
                ) : (
                  <strong>{scope.label}</strong>
                )}
              </div>
            )}
            {scope ? (
              <MemoryDocument
                key={section + '/' + scope.id}
                standalone
                label={label}
                ownerLabel={showOwner ? scope.label : undefined}
                actions={<MemoryRecallPreview scopes={[scope]} />}
                active={scope.writable && !readOnly}
                scope={scope}
                read={read}
                write={write}
              />
            ) : (
              <ContentState
                title={interfaceCopy(empty)}
                actions={
                  (section !== 'personal' || Boolean(scopeId)) &&
                  scopes.data?.some((item) => item.kind === 'personal') ? (
                    <Button onClick={() => setParams({ section: 'personal' })}>
                      {interfaceCopy('返回个人记忆')}
                    </Button>
                  ) : undefined
                }
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
