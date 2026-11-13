import './MemoryPage.css';
import { ArrowLeft } from 'lucide-react';
import { MaterialPreviewLayout } from '@keeco/components/advanced/resourceDocument/MaterialPreviewLayout';
import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Select, UnifiedSearchInput } from '@keeco/components/basic';
import { ContentState } from '@keeco/components/basic/ContentState';
import { GuestAccessEmpty } from '@keeco/components/advanced/auth/GuestAccess';
import type { MemoryScope, MemoryScopeView, SaveProjectMemory } from '@keeco/contracts';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useSignedIn } from '@keeco/shared/auth/useSignedIn';
import { useFileReadOnlyPresentation } from '@keeco/shared/hooks/useFileReadOnlyPresentation';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { scopedMemoryApi } from '@keeco/plugins/builtin/memory/client/api/scopedMemory';
import { scopedMemorySections } from '@keeco/plugins/builtin/memory/client/sections';
import { MemoryDocument } from '@keeco/plugins/builtin/memory/client/MemoryDocument';
import { MemoryRecallPreview } from '@keeco/plugins/builtin/memory/client/MemoryRecallPreview';
import { MaterialsHeadingTools } from '../../workspace/MaterialsCatalog';
import { FileSystemExplorer, type FileSystemItem } from '../../workspace/FileSystemExplorer';
import { formatMaterialTime } from '../../workspace/PersonalFilesBrowser';

type MemoryEntry = { id: string; text: string; group: string };

const dividerPattern = /^([-*_])\1{2,}$/;

function stripMarkdown(line: string) {
  return line
    .replace(/^[-*+]\s+/, '')
    .replace(/^>\s?/, '')
    .replace(/^\[([^\]]+)\]\([^)]*\)$/, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

/** Each scope stores one Markdown document: headings become row groups, other lines become rows. */
function parseMemoryEntries(text: string) {
  const entries: MemoryEntry[] = [];
  let group = '';
  let index = 0;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || dividerPattern.test(line)) continue;
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) {
      group = stripMarkdown(heading[1]!);
      continue;
    }
    const entryText = stripMarkdown(line);
    if (entryText) entries.push({ id: `memory-entry-${index++}`, text: entryText, group });
  }
  return entries;
}

export default function MemoryPage() {
  useInterfaceLanguage();
  const signedIn = useSignedIn();
  const readOnly = useFileReadOnlyPresentation();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [openedScope, setOpenedScope] = useState<string>();

  const sectionParam = params.get('section');
  const section: MemoryScope = scopedMemorySections.some((item) => item.value === sectionParam)
    ? (sectionParam as MemoryScope)
    : 'personal';
  const scopeId = params.get('scope') ?? '';

  const scopesQuery = useQuery({
    queryKey: ['memory-scopes'],
    queryFn: ({ signal }) => scopedMemoryApi.scopes({ signal }),
    enabled: signedIn
  });
  const sectionOptions = useMemo(
    () => (scopesQuery.data ?? []).filter((item) => item.kind === section),
    [scopesQuery.data, section]
  );
  const scope: MemoryScopeView | undefined =
    sectionOptions.find((item) => item.id === scopeId) ?? sectionOptions[0];
  const scopeRef = useMemo(
    () => (scope ? { kind: scope.kind, id: scope.id } : undefined),
    [scope?.kind, scope?.id]
  );

  const documentQuery = useQuery({
    queryKey: ['memory-document', scopeRef?.kind, scopeRef?.id],
    queryFn: ({ signal }) => scopedMemoryApi.read(scopeRef!, { signal }),
    enabled: signedIn && Boolean(scopeRef)
  });

  const readDocument = useCallback(
    () =>
      queryClient.fetchQuery({
        queryKey: ['memory-document', scopeRef?.kind, scopeRef?.id],
        queryFn: ({ signal }) => scopedMemoryApi.read(scopeRef!, { signal })
      }),
    [queryClient, scopeRef]
  );
  const writeDocument = useCallback(
    (input: SaveProjectMemory & { private: boolean }) =>
      scopedMemoryApi.save({ ...input, scope: scopeRef! }).then((result) => {
        void queryClient.invalidateQueries({ queryKey: ['memory-document'] });
        return result;
      }),
    [queryClient, scopeRef]
  );

  const sectionLabel =
    scopedMemorySections.find((item) => item.value === section)?.label ?? interfaceCopy('记忆');
  const kindOptions = scopedMemorySections.filter(
    (item) =>
      item.value === 'personal' || (scopesQuery.data ?? []).some((row) => row.kind === item.value)
  );

  const document = documentQuery.data;
  const entries = useMemo(
    () => parseMemoryEntries(document?.memory.text ?? ''),
    [document?.memory.text]
  );
  const keyword = search.trim().toLocaleLowerCase();
  const visibleEntries = entries.filter(
    (entry) =>
      !keyword ||
      entry.text.toLocaleLowerCase().includes(keyword) ||
      entry.group.toLocaleLowerCase().includes(keyword)
  );
  const items: FileSystemItem[] = visibleEntries.map((entry) => ({
    id: entry.id,
    name: entry.text,
    icon: <spectrumIcons.memory size={24} aria-hidden />,
    type: entry.group || sectionLabel,
    modified: document?.updatedAt ? formatMaterialTime(document.updatedAt) : '—',
    cells: {
      status: document ? interfaceCopy(document.enabled ? '已记录' : '已停用') : '—'
    }
  }));

  if (!signedIn)
    return (
      <div className="materials-library">
        <GuestAccessEmpty description={interfaceCopy('登录后查看记忆')} />
      </div>
    );

  const scopeKey = scope ? `${scope.kind}/${scope.id}` : '';
  const documentOpen = Boolean(scope && openedScope === scopeKey);
  const memoryDocument = scope && (
    <MemoryDocument
      key={scopeKey}
      standalone
      labelVisible={false}
      actions={<MemoryRecallPreview scopes={[scope]} />}
      label={sectionLabel}
      readOnlyPresentation={readOnly}
      active={scope.writable && !readOnly}
      scope={scope}
      read={readDocument}
      write={writeDocument}
    />
  );

  const emptyTitle =
    section === 'team'
      ? '尚未加入团队'
      : section === 'agent'
        ? '暂无智能体'
        : section === 'project'
          ? '暂无项目'
          : '暂无记忆';

  return (
    <div className="materials-library">
      <MaterialsHeadingTools>
        <UnifiedSearchInput
          type="search"
          aria-label={interfaceCopy('搜索记忆')}
          placeholder={interfaceCopy('搜索记忆')}
          allowClear
          value={search}
          onChange={setSearch}
        />
      </MaterialsHeadingTools>
      {scopesQuery.isError ? (
        <ContentState
          layout="fill"
          tone="error"
          title={interfaceCopy('记忆暂时无法加载，请刷新重试')}
          actions={
            <Button onClick={() => void scopesQuery.refetch()}>{interfaceCopy('重试')}</Button>
          }
        />
      ) : scopesQuery.isLoading ? (
        <ContentState layout="fill" busy title={interfaceCopy('正在读取记忆')} />
      ) : !scope ? (
        <ContentState layout="fill" title={interfaceCopy(emptyTitle)} />
      ) : (
        <MaterialPreviewLayout
          onReturn={() => setOpenedScope(undefined)}
          preview={
            documentOpen && (
              <>
                <Button
                  type="text"
                  icon={<ArrowLeft size={16} />}
                  onClick={() => setOpenedScope(undefined)}
                >
                  {interfaceCopy('返回记忆列表')}
                </Button>
                <div className="materials-detail-header">
                  <spectrumIcons.memory size={48} />
                  <div className="materials-detail-heading">
                    <h2>{sectionLabel}</h2>
                    {scope.label !== sectionLabel && (
                      <div className="materials-detail-meta">{scope.label}</div>
                    )}
                  </div>
                </div>
                {memoryDocument}
              </>
            )
          }
        >
          <div className="materials-listing">
            <div className="memory-scope-row">
              <div className="memory-scope-selects">
                {kindOptions.length > 1 && (
                  <Select
                    aria-label={interfaceCopy('记忆范围')}
                    value={section}
                    options={kindOptions.map((item) => ({ value: item.value, label: item.label }))}
                    onChange={(next) => setParams({ section: next })}
                  />
                )}
                {sectionOptions.length > 1 && (
                  <Select
                    aria-label={interfaceCopy(section === 'project' ? '所属项目' : '所属范围')}
                    value={scope.id}
                    options={sectionOptions.map((item) => ({ value: item.id, label: item.label }))}
                    onChange={(next) => setParams({ section, scope: next })}
                  />
                )}
              </div>
              {document?.memory.text.trim() && (
                <Button type="text" data-material-entry onClick={() => setOpenedScope(scopeKey)}>
                  {interfaceCopy('查看全文')}
                </Button>
              )}
            </div>
            {document && !document.memory.text.trim() ? (
              memoryDocument
            ) : (
              <FileSystemExplorer
                browse
                chrome={false}
                label={sectionLabel}
                items={items}
                columns={['modified', 'status']}
                columnLabels={{
                  modified: interfaceCopy('最近更新'),
                  status: interfaceCopy('状态')
                }}
                onOpen={() => setOpenedScope(scopeKey)}
                loading={documentQuery.isLoading}
                error={
                  documentQuery.isError ? interfaceCopy('记忆暂时无法加载，请刷新重试') : undefined
                }
                emptyText={interfaceCopy(keyword ? '没有匹配的记忆' : '暂无记忆')}
                footer={
                  documentQuery.isError && (
                    <Button onClick={() => void documentQuery.refetch()}>
                      {interfaceCopy('重试')}
                    </Button>
                  )
                }
              />
            )}
          </div>
        </MaterialPreviewLayout>
      )}
    </div>
  );
}
