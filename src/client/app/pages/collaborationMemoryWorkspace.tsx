import { Button, Empty, Input, Skeleton, Tabs } from 'antd';
import { EditorContent, type Editor, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  Bold,
  Brain,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Pencil,
  Plus,
  Quote,
  Redo2,
  Search,
  Strikethrough,
  Undo2
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import type { CollaborationMemoryDocumentView, CoreMemoryEntityType } from '@tlaic/shared/api';
import { useCollaborationMemory, useUpdateCollaborationMemory } from '@tlaic/shared/hooks';
import { CatalogBrowseControls, CatalogItem, CatalogViewControls } from '@tlaic/shared/ui';
import type { CollaborationMemoryItem } from './collaborationSideItems';
import './collaborationMemberWorkspace.css';
import './collaborationKnowledgeWorkspaces.css';
import './collaborationMemoryWorkspace.css';
import './collaborationCatalogList.css';

const MEMORY_LAYER_LABELS: Record<CoreMemoryEntityType, string> = {
  collaboration: '协作记忆',
  agent: '智能体记忆',
  user: '成员记忆',
  team: '团队记忆',
  tenant: '全局记忆'
};

export function CollaborationMemoryWorkspace({
  collaborationId,
  currentUserId,
  traces = []
}: {
  collaborationId: string;
  currentUserId?: string;
  traces?: CollaborationMemoryItem[];
}) {
  const memory = useCollaborationMemory(collaborationId, { enabled: Boolean(collaborationId) });
  const [layer, setLayer] = useState<CoreMemoryEntityType>('collaboration');
  const [showTraces, setShowTraces] = useState(false);
  const [query, setQuery] = useState('');
  const [traceSource, setTraceSource] = useState<'all' | CollaborationMemoryItem['source']>('all');
  const [traceSort, setTraceSort] = useState<'recent' | 'oldest'>('recent');
  const [traceLayout, setTraceLayout] = useState<'list' | 'grid'>('list');
  const [editRequest, setEditRequest] = useState(0);
  const documents = memory.data?.documents ?? [];
  const keyword = query.trim().toLowerCase();
  const visibleDocuments = documents.filter(
    (document) =>
      document.entityType === layer &&
      (!keyword || `${document.label} ${document.text}`.toLowerCase().includes(keyword))
  );
  const visibleTraces = traces
    .filter(
      (trace) =>
        (traceSource === 'all' || trace.source === traceSource) &&
        (!keyword || trace.summary.toLowerCase().includes(keyword))
    )
    .sort((left, right) =>
      traceSort === 'recent'
        ? (right.occurredAt ?? '').localeCompare(left.occurredAt ?? '')
        : (left.occurredAt ?? '').localeCompare(right.occurredAt ?? '')
    );

  useEffect(() => {
    setLayer('collaboration');
    setShowTraces(false);
    setQuery('');
    setTraceSource('all');
    setTraceSort('recent');
    setTraceLayout('list');
    setEditRequest(0);
  }, [collaborationId]);

  return (
    <section
      className="collaboration-member-workspace collaboration-memory-workspace collaboration-memory-tabbed"
      aria-label="协作记忆"
    >
      <div className="collaboration-workspace-content">
        <div className="collaboration-memory-navigation">
          {showTraces ? (
            <Button
              onClick={() => {
                setShowTraces(false);
                setQuery('');
              }}
            >
              返回记忆
            </Button>
          ) : (
            <Tabs
              className="app-page-tabs"
              activeKey={layer}
              onChange={(key) => {
                setLayer(key as CoreMemoryEntityType);
                setQuery('');
                setEditRequest(0);
              }}
              items={Object.entries(MEMORY_LAYER_LABELS).map(([key, label]) => ({ key, label }))}
            />
          )}
          {!showTraces ? (
            <Button
              onClick={() => {
                setShowTraces(true);
                setQuery('');
              }}
            >
              使用记录
            </Button>
          ) : null}
        </div>
        <header className="collaboration-memory-page-heading">
          <h2>{showTraces ? '使用记录' : MEMORY_LAYER_LABELS[layer]}</h2>
          <div className="collaboration-memory-page-actions">
            {!showTraces && layer !== 'collaboration' ? (
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                allowClear
                placeholder="搜索记忆"
                prefix={<Search size={14} />}
                aria-label="搜索记忆"
              />
            ) : null}
            {!showTraces && layer === 'collaboration' && visibleDocuments[0]?.canEditText ? (
              <Button
                icon={<Pencil size={14} />}
                onClick={() => setEditRequest((value) => value + 1)}
              >
                编辑记忆
              </Button>
            ) : null}
          </div>
        </header>
        {showTraces ? (
          <CatalogBrowseControls
            searchLabel="搜索使用记录"
            searchPlaceholder="搜索记忆使用记录"
            searchValue={query}
            onSearchChange={setQuery}
            filterLabel="使用记录类型"
            options={[
              { value: 'all', label: '全部' },
              { value: 'recall', label: '已召回' },
              { value: 'write', label: '已写入' },
              { value: 'append', label: '已追加' }
            ]}
            value={traceSource}
            onFilterChange={setTraceSource}
            searchActions={
              <CatalogViewControls
                label="使用记录"
                sort={traceSort}
                sortOptions={[
                  { value: 'recent', label: '最近使用' },
                  { value: 'oldest', label: '最早使用' }
                ]}
                onSortChange={setTraceSort}
                layout={traceLayout}
                onLayoutChange={setTraceLayout}
              />
            }
          />
        ) : null}
        {memory.isLoading && !memory.data ? (
          <Skeleton active paragraph={{ rows: 4 }} />
        ) : memory.error ? (
          <div className="collaboration-memory-error">
            <span>协作记忆暂时无法读取</span>
            <Button onClick={() => void memory.refetch()}>重试</Button>
          </div>
        ) : showTraces ? (
          visibleTraces.length ? (
            <div
              className="collaboration-memory-traces collaboration-catalog-list"
              data-layout={traceLayout}
            >
              {visibleTraces.map((trace) => (
                <CatalogItem
                  key={trace.id}
                  item={{
                    title: trace.summary,
                    description: trace.runId ? `关联执行 ${trace.runId}` : '协作中的记忆使用记录',
                    icon: <Brain size={22} aria-hidden />,
                    source: memorySourceLabel(trace.source),
                    tags: trace.layer ? [trace.layer] : [],
                    meta: formatMemoryTime(trace.occurredAt)
                  }}
                />
              ))}
            </div>
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无使用记录" />
          )
        ) : visibleDocuments.length ? (
          <div className="collaboration-memory-documents">
            {visibleDocuments.map((document) => (
              <CollaborationMemoryEditor
                key={`${collaborationId}:${document.entityType}:${document.entityId}`}
                collaborationId={collaborationId}
                document={document}
                canEdit={
                  document.canEditText &&
                  (document.entityType === 'collaboration' ||
                    (document.entityType === 'user' && document.entityId === currentUserId))
                }
                loading={false}
                editRequest={layer === 'collaboration' ? editRequest : 0}
              />
            ))}
          </div>
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={keyword ? '没有匹配的记忆' : '暂无记忆'}
          />
        )}
      </div>
    </section>
  );
}

function CollaborationMemoryEditor({
  collaborationId,
  document,
  canEdit,
  loading,
  editRequest
}: {
  collaborationId: string;
  document?: CollaborationMemoryDocumentView;
  canEdit: boolean;
  loading: boolean;
  editRequest: number;
}) {
  const updateMemory = useUpdateCollaborationMemory();
  const documentRef = useRef(document);
  const revisionRef = useRef(document?.revision ?? 1);
  const persistedHTMLRef = useRef('');
  const latestHTMLRef = useRef('');
  const editingRef = useRef(false);
  const saveEditorRef = useRef<(editor: Editor) => Promise<void>>(async () => undefined);
  const [editing, setEditing] = useState(false);
  const [empty, setEmpty] = useState(true);
  const [saveState, setSaveState] = useState<MemorySaveState>('idle');

  const editor = useEditor(
    {
      extensions: [StarterKit],
      content: '',
      editable: false,
      immediatelyRender: false,
      editorProps: {
        attributes: {
          'aria-label': '协作记忆内容',
          class: 'agent-home-memory-prosemirror',
          role: 'textbox'
        }
      },
      onCreate: ({ editor: instance }) => {
        const html = canonicalEditorHTML(instance);
        latestHTMLRef.current = html;
        setEmpty(!html);
      },
      onUpdate: ({ editor: instance }) => {
        const html = canonicalEditorHTML(instance);
        latestHTMLRef.current = html;
        setEmpty(!html);
      },
      onBlur: ({ editor: instance, event }) => {
        const nextTarget = event.relatedTarget;
        const editorSurface = instance.view.dom.closest('.agent-home-memory-editor-surface');
        if (nextTarget instanceof Node && editorSurface?.contains(nextTarget)) return;
        void saveEditorRef.current(instance);
      }
    },
    []
  );

  useEffect(() => {
    documentRef.current = document;
    if (document) revisionRef.current = document.revision;
  }, [document]);

  useEffect(() => {
    if (!editor || editingRef.current) return;
    editor.commands.setContent(memoryTextToEditorHTML(document?.text ?? ''), {
      emitUpdate: false
    });
    const html = canonicalEditorHTML(editor);
    persistedHTMLRef.current = html;
    latestHTMLRef.current = html;
    setEmpty(!html);
  }, [document?.entityId, document?.text, editor]);

  const saveEditor = useCallback(
    async (instance: Editor) => {
      const currentDocument = documentRef.current;
      if (!currentDocument || !canEdit || !editingRef.current) return;

      const draftHTML = latestHTMLRef.current;
      editingRef.current = false;
      setEditing(false);
      instance.setEditable(false);
      instance.commands.setContent(draftHTML, { emitUpdate: false });
      const nextHTML = canonicalEditorHTML(instance);
      latestHTMLRef.current = nextHTML;
      setEmpty(!nextHTML);

      if (nextHTML === persistedHTMLRef.current) {
        setSaveState('idle');
        return;
      }
      if (Array.from(nextHTML).length > MAX_MEMORY_TEXT_LENGTH) {
        setSaveState('too-long');
        return;
      }

      setSaveState('saving');
      try {
        const savedDocument = await updateMemory.mutateAsync({
          collaborationId,
          entityType: currentDocument.entityType,
          entityId: currentDocument.entityId,
          section: 'text',
          text: nextHTML,
          expectedRevision: revisionRef.current
        });
        persistedHTMLRef.current = nextHTML;
        revisionRef.current = savedDocument?.revision ?? revisionRef.current + 1;
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    },
    [canEdit, collaborationId, updateMemory]
  );

  useEffect(() => {
    saveEditorRef.current = saveEditor;
  }, [saveEditor]);

  useEffect(() => {
    if (!editor || canEdit) return;
    editingRef.current = false;
    setEditing(false);
    editor.setEditable(false);
  }, [canEdit, editor]);

  const beginEditing = () => {
    if (!editor || !canEdit || editingRef.current || updateMemory.isPending) return;
    editingRef.current = true;
    setEditing(true);
    setSaveState('editing');
    editor.setEditable(true);
    editor.commands.focus('end');
  };

  useEffect(() => {
    if (editRequest > 0) beginEditing();
  }, [editRequest]);

  const statusText = memoryStatusText({
    isLoading: loading,
    saveState,
    updatedAt: document?.updatedAt
  });

  return (
    <article className="agent-home-memory-document">
      {document?.entityType !== 'collaboration' ? (
        <header className="agent-home-memory-document-head">
          <div>
            <h2>{document?.label || '协作记忆'}</h2>
          </div>
        </header>
      ) : null}
      {loading && !document ? (
        <p className="agent-home-memory-document-empty">正在读取…</p>
      ) : (
        <div
          className={`agent-home-memory-editor-surface${editing ? ' is-editing' : ''}${empty ? ' is-empty' : ''}`}
          data-editable={canEdit}
          onBlurCapture={(event) => {
            const nextTarget = event.relatedTarget;
            if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return;
            if (editor) void saveEditorRef.current(editor);
          }}
          onClick={beginEditing}
          onKeyDown={(event) => {
            if (!editing && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault();
              beginEditing();
            }
          }}
        >
          {editing && editor ? <MemoryRichTextToolbar editor={editor} /> : null}
          <div
            className="agent-home-memory-editor-canvas"
            onInput={(event) => {
              const editable = event.currentTarget.querySelector('.ProseMirror');
              if (!(editable instanceof HTMLElement)) return;
              latestHTMLRef.current = editable.innerHTML;
              setEmpty(!editable.textContent?.replace(/\u00a0/g, ' ').trim());
            }}
          >
            <EditorContent editor={editor} />
            {!loading && empty && !editing ? (
              canEdit ? (
                <button
                  type="button"
                  className="agent-home-memory-empty-action"
                  aria-label="点击开始编辑协作记忆"
                  onClick={beginEditing}
                >
                  <span>
                    <Plus size={16} aria-hidden />
                  </span>
                  点击开始编辑协作记忆
                </button>
              ) : (
                <p className="agent-home-memory-empty-readonly">暂无记忆</p>
              )
            ) : null}
          </div>
        </div>
      )}
      {statusText ? (
        <small className="collaboration-memory-save-status" data-state={saveState} role="status">
          {statusText}
        </small>
      ) : null}
      {saveState === 'error' ? (
        <p className="agent-home-memory-save-error">
          自动保存失败，内容可能已被其他协作者更新；点击正文编辑后可再次保存。
        </p>
      ) : saveState === 'too-long' ? (
        <p className="agent-home-memory-save-error">
          内容超过 131,072 个字符，已保留在当前页面但尚未保存。
        </p>
      ) : null}
    </article>
  );
}

function MemoryRichTextToolbar({ editor }: { editor: Editor }) {
  const active = useEditorState({
    editor,
    selector: ({ editor: instance }) => ({
      bold: instance.isActive('bold'),
      italic: instance.isActive('italic'),
      strike: instance.isActive('strike'),
      heading: instance.isActive('heading', { level: 2 }),
      bulletList: instance.isActive('bulletList'),
      orderedList: instance.isActive('orderedList'),
      blockquote: instance.isActive('blockquote'),
      canUndo: instance.can().undo(),
      canRedo: instance.can().redo()
    })
  });

  const keepEditorFocus = (event: React.MouseEvent<HTMLButtonElement>) => event.preventDefault();

  return (
    <div className="agent-home-memory-toolbar" role="toolbar" aria-label="协作记忆格式工具栏">
      <button
        type="button"
        className={active.bold ? 'is-active' : ''}
        aria-label="加粗"
        title="加粗"
        onMouseDown={keepEditorFocus}
        onClick={() => editor.chain().focus().toggleBold().run()}
      >
        <Bold size={16} aria-hidden />
      </button>
      <button
        type="button"
        className={active.italic ? 'is-active' : ''}
        aria-label="斜体"
        title="斜体"
        onMouseDown={keepEditorFocus}
        onClick={() => editor.chain().focus().toggleItalic().run()}
      >
        <Italic size={16} aria-hidden />
      </button>
      <button
        type="button"
        className={active.strike ? 'is-active' : ''}
        aria-label="删除线"
        title="删除线"
        onMouseDown={keepEditorFocus}
        onClick={() => editor.chain().focus().toggleStrike().run()}
      >
        <Strikethrough size={16} aria-hidden />
      </button>
      <span aria-hidden />
      <button
        type="button"
        className={active.heading ? 'is-active' : ''}
        aria-label="二级标题"
        title="二级标题"
        onMouseDown={keepEditorFocus}
        onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
      >
        <Heading2 size={16} aria-hidden />
      </button>
      <button
        type="button"
        className={active.bulletList ? 'is-active' : ''}
        aria-label="无序列表"
        title="无序列表"
        onMouseDown={keepEditorFocus}
        onClick={() => editor.chain().focus().toggleBulletList().run()}
      >
        <List size={16} aria-hidden />
      </button>
      <button
        type="button"
        className={active.orderedList ? 'is-active' : ''}
        aria-label="有序列表"
        title="有序列表"
        onMouseDown={keepEditorFocus}
        onClick={() => editor.chain().focus().toggleOrderedList().run()}
      >
        <ListOrdered size={16} aria-hidden />
      </button>
      <button
        type="button"
        className={active.blockquote ? 'is-active' : ''}
        aria-label="引用"
        title="引用"
        onMouseDown={keepEditorFocus}
        onClick={() => editor.chain().focus().toggleBlockquote().run()}
      >
        <Quote size={16} aria-hidden />
      </button>
      <span aria-hidden />
      <button
        type="button"
        aria-label="撤销"
        title="撤销"
        disabled={!active.canUndo}
        onMouseDown={keepEditorFocus}
        onClick={() => editor.chain().focus().undo().run()}
      >
        <Undo2 size={16} aria-hidden />
      </button>
      <button
        type="button"
        aria-label="重做"
        title="重做"
        disabled={!active.canRedo}
        onMouseDown={keepEditorFocus}
        onClick={() => editor.chain().focus().redo().run()}
      >
        <Redo2 size={16} aria-hidden />
      </button>
    </div>
  );
}

function memorySourceLabel(source: CollaborationMemoryItem['source']): string {
  switch (source) {
    case 'recall':
      return '已召回';
    case 'append':
      return '已追加';
    case 'write':
      return '已写入';
    default:
      return '过程记忆';
  }
}

function formatMemoryTime(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

const MAX_MEMORY_TEXT_LENGTH = 131072;

type MemorySaveState = 'idle' | 'editing' | 'saving' | 'saved' | 'error' | 'too-long';

function canonicalEditorHTML(editor: Editor): string {
  return editor.isEmpty ? '' : editor.getHTML();
}

function memoryTextToEditorHTML(value: string): string {
  if (!value.trim()) return '';
  if (/<\/?(?:p|h[1-6]|ul|ol|li|blockquote|pre|strong|em|s|br)\b/i.test(value)) return value;
  return renderToStaticMarkup(<ReactMarkdown skipHtml>{value}</ReactMarkdown>);
}

function memoryStatusText({
  isLoading,
  saveState,
  updatedAt
}: {
  isLoading: boolean;
  saveState: MemorySaveState;
  updatedAt?: string;
}): string {
  if (isLoading) return '正在读取…';
  if (saveState === 'editing') return '编辑中，离开正文后保存';
  if (saveState === 'saving') return '正在保存…';
  if (saveState === 'saved') return '已保存';
  if (saveState === 'error') return '保存失败';
  if (saveState === 'too-long') return '内容过长，尚未保存';
  return updatedAt ? `更新于 ${formatMemoryTime(updatedAt)}` : '';
}
