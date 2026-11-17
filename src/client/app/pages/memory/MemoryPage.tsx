import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import './MemoryPage.css';
import { useCallback, useId, useRef } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@keeco/components/basic';
import { ListToolbar } from '@keeco/components/advanced/PageSkeletons';
import { ContentState } from '@keeco/components/basic/ContentState';
import { GuestAccessEmpty } from '@keeco/components/advanced/auth/GuestAccess';
import type { MemoryScopeView, SaveProjectMemory } from '@keeco/contracts';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useSignedIn } from '@keeco/shared/auth/useSignedIn';
import { useFileReadOnlyPresentation } from '@keeco/shared/hooks/useFileReadOnlyPresentation';
import { scopedMemoryApi } from '@keeco/plugins/builtin/memory/client/api/scopedMemory';
import {
  memoryKindLabel,
  memoryScopeHref,
  scopedMemorySections
} from '@keeco/plugins/builtin/memory/client/sections';
import { MemoryDocument } from '@keeco/plugins/builtin/memory/client/MemoryDocument';
import { MemoryRecallPreview } from '@keeco/plugins/builtin/memory/client/MemoryRecallPreview';

function ScopedDocument({
  scope,
  label,
  readOnly,
  onBack
}: {
  scope: MemoryScopeView;
  label: string;
  readOnly: boolean;
  onBack: () => void;
}) {
  const queryClient = useQueryClient();
  const { kind, id } = scope;
  const read = useCallback(
    () =>
      queryClient.fetchQuery({
        queryKey: ['memory-document', kind, id],
        staleTime: 0,
        queryFn: ({ signal }) => scopedMemoryApi.read({ kind, id }, { signal })
      }),
    [queryClient, kind, id]
  );
  const write = useCallback(
    async (input: SaveProjectMemory & { private: boolean }) => {
      const result = await scopedMemoryApi.save({
        ...input,
        scope: { kind, id }
      });
      await queryClient.invalidateQueries({ queryKey: ['memory-document', kind, id] });
      return result;
    },
    [queryClient, kind, id]
  );
  return (
    <MemoryDocument
      label={label}
      ownerLabel={scope.kind === 'personal' || scope.kind === 'global' ? undefined : scope.label}
      onBack={onBack}
      actions={<MemoryRecallPreview scopes={[scope]} />}
      active={scope.writable && !readOnly}
      scope={scope}
      read={read}
      write={write}
    />
  );
}

export default function MemoryPage() {
  useInterfaceLanguage();
  const signedIn = useSignedIn();
  const readOnly = useFileReadOnlyPresentation();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const id = useId();
  const lastOpened = useRef('');
  const section = scopedMemorySections.find((item) => item.value === params.get('section'));
  const scopeId = params.get('scope');
  const scopes = useQuery({
    queryKey: ['memory-scopes'],
    queryFn: ({ signal }) => scopedMemoryApi.scopes({ signal }),
    enabled: signedIn
  });
  const available = scopes.data ?? [];
  const kinds = scopedMemorySections.filter(
    (kind) => kind === section || available.some((item) => item.kind === kind.value)
  );
  const cards = kinds
    .filter((item) => !section || section === item)
    .flatMap((item) =>
      available.filter((owner) => owner.kind === item.value).map((owner) => ({ owner, item }))
    );
  const scope = available.find((item) => item.kind === section?.value && item.id === scopeId);
  function returnToList() {
    if (location.state?.fromMemoryCatalog) navigate(-1);
    else setParams(section ? { section: section.value } : {}, { replace: true });
  }
  const empty = section
    ? {
        team: '尚未加入团队',
        agent: '暂无智能体',
        project: '暂无项目',
        personal: '暂无记忆',
        global: '暂无记忆'
      }[section.value]
    : '暂无记忆';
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
      ) : scopeId !== null ? (
        scope && section ? (
          <ScopedDocument
            key={scope.kind + '/' + scope.id}
            scope={scope}
            label={section.label}
            readOnly={readOnly}
            onBack={returnToList}
          />
        ) : (
          <ContentState
            title={interfaceCopy('当前记忆范围不可用')}
            actions={<Button onClick={returnToList}>{interfaceCopy('返回列表')}</Button>}
          />
        )
      ) : (
        <div className="memory-catalog">
          {kinds.length > 1 && (
            <ListToolbar divided>
              <div className="tm-option-pills" role="group" aria-label={interfaceCopy('记忆范围')}>
                <Button aria-pressed={!section} onClick={() => setParams({}, { replace: true })}>
                  {interfaceCopy('全部')}
                </Button>
                {kinds.map((item) => (
                  <Button
                    key={item.value}
                    aria-pressed={item === section}
                    onClick={() => setParams({ section: item.value }, { replace: true })}
                  >
                    {memoryKindLabel(item.value)}
                  </Button>
                ))}
              </div>
            </ListToolbar>
          )}
          <section className="memory-catalog-section">
            <div className="memory-library-heading">
              <h2>{interfaceCopy('记忆空间')}</h2>
              <PluginSurface slot="memory.catalog.action" />
            </div>
            <div className="memory-catalog-grid">
              {cards.map(({ owner, item }) => {
                const key = owner.kind + '/' + owner.id;
                const name =
                  owner.kind === 'personal' || owner.kind === 'global' ? item.label : owner.label;
                const labelId = id + key;
                return (
                  <Link
                    key={key}
                    className="memory-catalog-card"
                    to={memoryScopeHref(owner.kind, owner.id)}
                    state={{ fromMemoryCatalog: true }}
                    aria-labelledby={labelId}
                    aria-describedby={labelId + '-meta'}
                    ref={(node) => {
                      if (node && lastOpened.current === key) {
                        node.focus();
                        lastOpened.current = '';
                      }
                    }}
                    onClick={(event) => {
                      if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
                        lastOpened.current = key;
                    }}
                  >
                    <item.icon size={48} aria-hidden />
                    <span className="memory-card-copy">
                      <strong id={labelId}>{name}</strong>
                      <span id={labelId + '-meta'}>
                        {memoryKindLabel(owner.kind)} ·{' '}
                        {interfaceCopy(owner.writable && !readOnly ? '可编辑' : '只读')}
                      </span>
                    </span>
                  </Link>
                );
              })}
            </div>
            {cards.length === 0 && <p className="memory-muted">{interfaceCopy(empty)}</p>}
          </section>
        </div>
      )}
    </div>
  );
}
