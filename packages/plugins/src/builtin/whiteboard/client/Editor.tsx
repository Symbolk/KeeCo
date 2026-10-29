import { TextInput, MultilineInput } from '@keeco/components/basic/TextFields';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Dropdown } from '@keeco/components/basic';
import { drawingHistory } from './history';
import { apiCommand, apiGet } from '@keeco/shared/api/client';
import { createClientIdempotencyKey } from '@keeco/shared/api/idempotency';
import {
  Undo2,
  Redo2,
  Shapes,
  MoreHorizontal,
  Check,
  LoaderCircle,
  CircleAlert,
  Copy,
  Trash2,
  LockKeyhole,
  Group,
  AlignStartVertical,
  X,
  ArrowUpRight,
  Circle,
  Diamond,
  Eraser,
  Frame,
  Hand,
  ImagePlus,
  MousePointer2,
  Pencil,
  Square,
  StickyNote,
  Type
} from 'lucide-react';
import { WhiteboardCanvas, type DrawingTool } from './Canvas';
import {
  backupSchema,
  boardSvg,
  bounds,
  objectBody,
  type BoardBatch,
  type BoardCommand,
  type BoardObject,
  type Whiteboard
} from '../model';
import { exportBoard, exportNote, exportPng, printPdf, renderPng } from './export';
import './Whiteboard.css';

export interface WhiteboardEditorProps {
  presentation?: 'dialog' | 'workspace';
  boardId?: string;
  sessionId?: string;
  tabKey: string;
  onOpen: (id: string, title: string) => void;
  onAsk: (text: string, files?: File[]) => void;
  registerGuard: (
    key: string,
    guard?: () => boolean | Promise<boolean>,
    canReplace?: () => boolean
  ) => void;
}
const tools: { key: DrawingTool; label: string; icon: typeof Pencil }[] = [
  { key: 'select', label: '选择', icon: MousePointer2 },
  { key: 'hand', label: '移动画布', icon: Hand },
  { key: 'stroke', label: '画笔', icon: Pencil },
  { key: 'erase', label: '橡皮', icon: Eraser },
  { key: 'text', label: '文字', icon: Type },
  { key: 'sticky', label: '便签', icon: StickyNote },
  { key: 'rect', label: '矩形', icon: Square },
  { key: 'ellipse', label: '圆形', icon: Circle },
  { key: 'diamond', label: '菱形', icon: Diamond },
  { key: 'arrow', label: '连接线', icon: ArrowUpRight },
  { key: 'frame', label: '分区', icon: Frame }
];
const colors = [
  '#111111',
  '#6b7280',
  '#92400e',
  '#dc2626',
  '#f97316',
  '#f59e0b',
  '#16a34a',
  '#0d9488',
  '#06b6d4',
  '#2563eb',
  '#4f46e5',
  '#9333ea',
  '#db2777'
];
const primaryTools = ['select', 'stroke', 'text', 'erase', 'hand'];
const message = (e: unknown) => (e instanceof Error ? e.message : '操作未完成，请重试。');
export default function WhiteboardEditor({
  presentation = 'workspace',
  boardId,
  sessionId,
  tabKey,
  onOpen,
  onAsk,
  registerGuard
}: WhiteboardEditorProps) {
  const [board, setBoard] = useState<Whiteboard>();
  const [list, setList] = useState<{ id: string; title: string; updatedAt: string }[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [interacting, setInteracting] = useState(false);
  const [failed, setFailed] = useState<BoardCommand>();
  const [selected, setSelected] = useState<string[]>([]);
  const [tool, setTool] = useState<DrawingTool>('stroke');
  const [color, setColor] = useState('#111111');
  const [lineWidth, setLineWidth] = useState(4);
  const [editing, setEditing] = useState<BoardObject>();
  const [editText, setEditText] = useState('');
  const [noteId, setNoteId] = useState<string>();
  const [noteText, setNoteText] = useState('');
  const [noteDirty, setNoteDirty] = useState(false);
  const [history, setHistory] = useState(false);
  const [notesMenu, setNotesMenu] = useState(false);
  const [objectsMenu, setObjectsMenu] = useState(false);
  const [titleDraft, setTitleDraft] = useState<string>();
  const composing = useRef(false);
  const upload = useRef<HTMLInputElement>(null);
  const backupInput = useRef<HTMLInputElement>(null);
  const active = useRef(true),
    busy = useRef(false);
  const dirty = useRef(false);
  dirty.current =
    interacting ||
    saving ||
    sharing ||
    Boolean(failed) ||
    Boolean(editing) ||
    noteDirty ||
    titleDraft !== undefined;
  const accept = useCallback((next: Whiteboard) => {
    if (active.current) setBoard((old) => (!old || next.version >= old.version ? next : old));
  }, []);
  useEffect(() => {
    active.current = true;
    const load = async () => {
      if (busy.current) return;
      try {
        if (boardId) accept(await apiGet<Whiteboard>(`/api/v1/whiteboards/${boardId}`));
        else {
          const rows = await apiGet<typeof list>('/api/v1/whiteboards');
          if (active.current) setList(rows);
        }
      } catch (e) {
        if (active.current) setError(message(e));
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 1800);
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (dirty.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    registerGuard(
      tabKey,
      () => {
        if (!dirty.current) return true;
        setError('尚有未保存内容，请保存、重试或明确放弃后再关闭白板。');
        return false;
      },
      () => !dirty.current
    );
    return () => {
      active.current = false;
      clearInterval(timer);
      window.removeEventListener('beforeunload', beforeUnload);
      registerGuard(tabKey);
    };
  }, [boardId, accept, registerGuard, tabKey]);
  const command = async (cmd: BoardCommand) => {
    if (!boardId || busy.current) throw new Error('请等待当前保存完成。');
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const next = await apiCommand<Whiteboard>(`/api/v1/whiteboards/${boardId}`, cmd);
      accept(next);
      setFailed(undefined);
      return next;
    } catch (e) {
      setFailed(cmd);
      setError(message(e));
      throw e;
    } finally {
      busy.current = false;
      if (active.current) setSaving(false);
    }
  };
  const commit = (batch: Omit<BoardBatch, 'key'>) =>
    command({
      action: 'apply',
      batch: { ...batch, key: createClientIdempotencyKey('whiteboard') }
    }).then((next) => {
      if (batch.creates.some((c) => c.body.kind === 'text')) {
        const created = next.objects.find(
          (o) => o.kind === 'text' && !board?.objects.some((old) => old.id === o.id)
        );
        if (created) {
          setEditing(created);
          setEditText(created.text);
          setSelected([created.id]);
        }
      }
      return next;
    });
  const create = async () => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      const next = await apiCommand<Whiteboard>('/api/v1/whiteboards', { title: '未命名白板' });
      onOpen(next.id, next.title);
    } catch (e) {
      setError(message(e));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  const importBackup = async (file?: File) => {
    if (!file || busy.current) return;
    if (file.size > 12_000_000) throw new Error('备份文件超过容量限制。');
    const backup = backupSchema.safeParse(JSON.parse(await file.text()));
    if (!backup.success) throw new Error('这不是有效的白板备份。');
    busy.current = true;
    setSaving(true);
    try {
      const next = await apiCommand<Whiteboard>('/api/v1/whiteboards/import', backup.data);
      onOpen(next.id, next.title);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  const chosen = board?.objects.filter((o) => selected.includes(o.id)) ?? [];
  const content = chosen.length ? chosen : (board?.objects ?? []);
  const edit = (id: string) => {
    const o = board?.objects.find((o) => o.id === id);
    if (!o || o.locked || saving || failed) return;
    setEditing(o);
    setEditText(o.text);
  };
  const saveText = async () => {
    if (!editing || composing.current) return;
    const { id, version, ...body } = editing;
    await commit({
      creates: [],
      reads: [],
      deletes: [],
      updates: [
        {
          id,
          version,
          body: {
            ...body,
            text: editText,
            height: Math.max(body.height, editText.split('\n').length * body.fontSize * 1.4 + 24)
          }
        }
      ]
    });
    setEditing(undefined);
  };
  const ask = async (note = false) => {
    if (!board || sharing) return;
    setSharing(true);
    try {
      const files = content.length
        ? [new File([await renderPng(content)], `${board.title}-选区.png`, { type: 'image/png' })]
        : [];
      if (sessionId)
        await command({
          action: 'scope',
          sessionId,
          version: board.version,
          ids: content.map((o) => o.id)
        });
      onAsk(
        !sessionId
          ? ''
          : note
            ? `请将我刚刚分享的白板「${board.title}」内容整理成独立图文笔记，保留重要文字和图示。手写或图片中看不清的地方请标明，不要猜测。`
            : `请和我一起编辑白板「${board.title}」。我已分享${chosen.length ? '选中内容' : '当前白板内容'}，请读取最新内容，在保留原有内容的基础上：`,
        files
      );
    } finally {
      setSharing(false);
    }
  };
  const note = board?.notes.find((n) => n.id === noteId);
  const openNote = (id: string) => {
    const n = board?.notes.find((n) => n.id === id);
    if (n && !noteDirty) {
      setNoteId(id);
      setNoteText(n.markdown);
    }
  };
  const makeNote = async () => {
    if (!board || !content.length) return;
    const next = await command({
      action: 'note',
      key: createClientIdempotencyKey('whiteboard-note'),
      version: board.version,
      ids: content.map((o) => o.id),
      title: `${board.title} · 图文笔记`
    });
    const n = next.notes.at(-1)!;
    setNoteId(n.id);
    setNoteText(n.markdown);
  };
  const importImage = async (file?: File) => {
    if (!file || !board) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 1_000_000)
      throw new Error('请使用不超过 1MB 的 PNG、JPEG 或 WebP 图片。');
    const image = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onerror = reject;
      r.onload = () => resolve(String(r.result));
      r.readAsDataURL(file);
    });
    const bitmap = await createImageBitmap(file);
    try {
      if (bitmap.width * bitmap.height > 20_000_000) throw new Error('图片尺寸过大，请先缩小。');
      const ratio = Math.min(1, 600 / bitmap.width, 500 / bitmap.height),
        b = bounds(board.objects);
      await commit({
        creates: [
          {
            ref: 'image',
            body: objectBody.parse({
              kind: 'image',
              x: b.x + b.width + 24,
              y: b.y + 24,
              width: bitmap.width * ratio,
              height: bitmap.height * ratio,
              image
            })
          }
        ],
        reads: [],
        updates: [],
        deletes: []
      });
    } finally {
      bitmap.close();
    }
  };
  const remove = () =>
    commit({
      creates: [],
      updates: [],
      reads: [],
      deletes: chosen.filter((o) => !o.locked).map((o) => ({ id: o.id, version: o.version }))
    });
  const alter = (fn: (o: BoardObject) => BoardObject) =>
    commit({
      creates: [],
      deletes: [],
      reads: [],
      updates: chosen.map(fn).map(({ id, version, ...body }) => ({ id, version, body }))
    });
  const duplicate = () => {
    const map = new Map(chosen.map((o, i) => [o.id, `copy${i}`]));
    return commit({
      reads: [],
      updates: [],
      deletes: [],
      creates: chosen.map(({ id, version: _version, ...o }) => ({
        ref: map.get(id)!,
        body: {
          ...o,
          x: o.x + 24,
          y: o.y + 24,
          ...(o.from ? { from: map.get(o.from) ?? o.from } : {}),
          ...(o.to ? { to: map.get(o.to) ?? o.to } : {})
        }
      }))
    });
  };
  const group = async () => {
    const b = bounds(chosen);
    await commit({
      reads: [],
      deletes: [],
      creates: [
        {
          ref: 'group',
          body: objectBody.parse({ kind: 'frame', ...b, text: '分组', stroke: color })
        }
      ],
      updates: chosen.map(({ id, version, ...body }) => ({
        id,
        version,
        body: { ...body, group: 'group' }
      }))
    });
  };
  const act = (fn: () => Promise<unknown>) => {
    void fn().catch((e) => setError(message(e)));
  };
  if (!boardId)
    return (
      <section className="wb-library" aria-label="白板目录">
        <header>
          <div>
            <h2>白板</h2>
          </div>
          <div>
            <Button type="text" disabled={saving} onClick={() => act(create)}>
              新建白板
            </Button>
            <Button type="text" disabled={saving} onClick={() => backupInput.current?.click()}>
              导入备份
            </Button>
            <input
              ref={backupInput}
              hidden
              type="file"
              accept="application/json,.json"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                act(() => importBackup(file));
              }}
            />
          </div>
        </header>
        {error && <p role="alert">{error}</p>}
        <div className="wb-library-list">
          {list.map((row) => (
            <button key={row.id} onClick={() => onOpen(row.id, row.title)}>
              <Frame size={22} />
              <strong>{row.title}</strong>
              <span>{new Date(row.updatedAt).toLocaleString()}</span>
            </button>
          ))}
        </div>
      </section>
    );
  if (!board)
    return (
      <section className="wb-library">
        <p role={error ? 'alert' : 'status'}>{error || '正在打开白板…'}</p>
      </section>
    );
  const historyActions = drawingHistory(board.operations);
  const blocked =
    interacting ||
    saving ||
    sharing ||
    Boolean(failed) ||
    Boolean(editing) ||
    titleDraft !== undefined ||
    noteDirty;
  const revert = (operationId?: string) => {
    if (operationId)
      act(() =>
        command({
          action: 'revert',
          operationId,
          key: createClientIdempotencyKey('whiteboard-history')
        })
      );
  };
  const selectTool = (next: DrawingTool) => {
    setTool(next);
    setSelected([]);
  };
  return (
    <section
      className={`wb-editor${presentation === 'dialog' ? ' wb-editor-dialog' : ''}`}
      aria-label="白板编辑器"
      onKeyDownCapture={(e) => {
        if ((e.target as HTMLElement).matches('input,textarea,[contenteditable]') || blocked)
          return;
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          e.stopPropagation();
          act(remove);
        }
        if ((e.ctrlKey || e.metaKey) && e.key === 'd') {
          e.preventDefault();
          e.stopPropagation();
          act(duplicate);
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          e.stopPropagation();
          revert(e.shiftKey ? historyActions.redo : historyActions.undo);
        }
        if (e.key === 'Escape') {
          e.stopPropagation();
          setSelected([]);
          setTool('select');
          setHistory(false);
          setNotesMenu(false);
          setObjectsMenu(false);
        }
        if (!e.ctrlKey && !e.metaKey && !e.altKey) {
          const shortcut = (
            { v: 'select', p: 'stroke', t: 'text', e: 'erase', h: 'hand' } as Record<
              string,
              DrawingTool
            >
          )[e.key.toLowerCase()];
          if (shortcut) {
            e.preventDefault();
            e.stopPropagation();
            selectTool(shortcut);
          }
        }
      }}
      onPaste={(e) => {
        if ((e.target as HTMLElement).matches('input,textarea')) return;
        const file = e.clipboardData.files[0];
        if (file) {
          e.preventDefault();
          act(() => importImage(file));
        }
      }}
    >
      <header className="wb-header">
        <div className="wb-heading">
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                {
                  key: 'rename',
                  label: '重命名',
                  disabled: blocked,
                  onClick: () => setTitleDraft(board.title)
                },
                {
                  key: 'objects',
                  label: '对象',
                  onClick: () => {
                    setObjectsMenu(!objectsMenu);
                    setHistory(false);
                    setNotesMenu(false);
                  }
                },
                {
                  key: 'history',
                  label: '历史',
                  onClick: () => {
                    setHistory(!history);
                    setObjectsMenu(false);
                    setNotesMenu(false);
                  }
                },
                { type: 'divider' },
                {
                  key: 'png',
                  label: '导出 PNG',
                  onClick: () => act(() => exportPng(content, board.title))
                },
                {
                  key: 'svg',
                  label: '导出 SVG',
                  onClick: () => exportBoard(board, content, 'svg')
                },
                {
                  key: 'backup',
                  label: '导出备份',
                  onClick: () => exportBoard(board, content, 'json')
                },
                {
                  key: 'pdf',
                  label: '打印 / 保存 PDF',
                  onClick: () => {
                    try {
                      printPdf(board.title, boardSvg(content));
                    } catch (e) {
                      setError(message(e));
                    }
                  }
                },
                { type: 'divider' },
                {
                  key: 'note',
                  label: '整理成笔记',
                  disabled: blocked || !content.length,
                  onClick: () => act(makeNote)
                },
                {
                  key: 'notes',
                  label: '图文笔记',
                  disabled: !board.notes.length,
                  onClick: () => {
                    setNotesMenu(!notesMenu);
                    setHistory(false);
                    setObjectsMenu(false);
                  }
                }
              ]
            }}
          >
            <Button type="text" aria-label="白板菜单" title={board.title}>
              <MoreHorizontal size={20} />
            </Button>
          </Dropdown>
          <span
            role="status"
            className="wb-save-state"
            aria-label={saving ? '保存中…' : failed ? '未保存' : '已保存'}
            title={saving ? '保存中…' : failed ? '未保存' : '已保存'}
          >
            {saving ? (
              <LoaderCircle size={14} />
            ) : failed ? (
              <CircleAlert size={14} />
            ) : (
              <Check size={14} />
            )}
          </span>
        </div>
        {!note && (
          <div className="wb-header-actions">
            <Button
              type="text"
              aria-label="撤销"
              title="撤销 (⌘/Ctrl Z)"
              disabled={blocked || !historyActions.undo}
              onClick={() => revert(historyActions.undo)}
            >
              <Undo2 size={19} />
            </Button>
            <Button
              type="text"
              aria-label="重做"
              title="重做 (⌘/Ctrl Shift Z)"
              disabled={blocked || !historyActions.redo}
              onClick={() => revert(historyActions.redo)}
            >
              <Redo2 size={19} />
            </Button>
          </div>
        )}
      </header>
      {titleDraft !== undefined && (
        <form
          className="wb-rename"
          onSubmit={(e) => {
            e.preventDefault();
            act(async () => {
              const next = await command({
                action: 'rename',
                title: titleDraft,
                version: board.version
              });
              setTitleDraft(undefined);
              onOpen(next.id, next.title);
            });
          }}
        >
          <TextInput
            autoFocus
            aria-label="白板名称"
            value={titleDraft}
            maxLength={160}
            onChange={(e) => setTitleDraft(e.target.value)}
          />
          <Button type="text" htmlType="submit" disabled={saving || !titleDraft.trim()}>
            保存
          </Button>
          <Button type="text" disabled={saving} onClick={() => setTitleDraft(undefined)}>
            取消
          </Button>
        </form>
      )}
      {error && (
        <div className="wb-error" role="alert">
          {error}
          {failed && (
            <>
              <Button
                type="text"
                disabled={saving}
                onClick={() =>
                  act(async () => {
                    await command(failed);
                    if (failed.action === 'apply') setEditing(undefined);
                  })
                }
              >
                重试原操作
              </Button>
              <Button
                type="text"
                onClick={() => {
                  setFailed(undefined);
                  setError('');
                }}
              >
                放弃未保存操作
              </Button>
            </>
          )}
        </div>
      )}
      {note && (
        <div className="wb-note" aria-label="图文笔记">
          <div className="wb-note-bar">
            <strong>{note.title}</strong>
            <span>来源版本 {note.sourceVersion} · 原白板保留</span>
            {note.objectIds.some(
              (id) => !board.objects.some((o) => o.id === id && o.version <= note.sourceVersion)
            ) && <span>来源已更新 · 笔记内容保留</span>}
            <Button
              type="text"
              disabled={!noteDirty || saving}
              onClick={() =>
                act(async () => {
                  await command({
                    action: 'editNote',
                    noteId: note.id,
                    version: note.version,
                    markdown: noteText
                  });
                  setNoteDirty(false);
                })
              }
            >
              保存笔记
            </Button>
            <Button type="text" disabled={noteDirty} onClick={() => exportNote(note)}>
              导出图文包
            </Button>
            <Button
              type="text"
              disabled={noteDirty}
              onClick={() => {
                try {
                  printPdf(note.title, note.svg, note.markdown);
                } catch (e) {
                  setError(message(e));
                }
              }}
            >
              打印 / 保存 PDF
            </Button>
            <Button type="text" disabled={noteDirty} onClick={() => setNoteId(undefined)}>
              返回白板
            </Button>
          </div>
          <div className="wb-note-content">
            <MultilineInput
              aria-label="笔记正文"
              value={noteText}
              onChange={(e) => {
                setNoteText(e.target.value);
                setNoteDirty(true);
              }}
            />
            <img
              alt="笔记来源白板图示"
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(note.svg)}`}
            />
          </div>
        </div>
      )}
      {!note && (
        <div className="wb-main">
          <WhiteboardCanvas
            objects={board.objects}
            selected={selected}
            onSelect={setSelected}
            tool={tool}
            color={color}
            lineWidth={lineWidth}
            busy={blocked && !interacting}
            commit={commit}
            onInteracting={setInteracting}
            onEdit={edit}
            onError={setError}
          />
          <div className="wb-tools" role="toolbar" aria-label="绘图工具">
            {primaryTools
              .map((key) => tools.find((t) => t.key === key)!)
              .map((t) => (
                <Button
                  key={t.key}
                  type="text"
                  aria-label={t.label}
                  title={t.label}
                  aria-pressed={tool === t.key}
                  disabled={blocked}
                  onClick={() => selectTool(t.key)}
                >
                  <t.icon size={20} />
                </Button>
              ))}
            <Dropdown
              trigger={['click']}
              menu={{
                items: [
                  ...tools
                    .filter((t) => !primaryTools.includes(t.key))
                    .map((t) => ({
                      key: t.key,
                      label: t.label,
                      icon: <t.icon size={17} />,
                      onClick: () => selectTool(t.key)
                    })),
                  {
                    key: 'image',
                    label: '插入图片',
                    icon: <ImagePlus size={17} />,
                    onClick: () => upload.current?.click()
                  }
                ],
                selectedKeys: [tool]
              }}
            >
              <Button
                type="text"
                aria-label="图形与图片"
                title="图形与图片"
                aria-pressed={!primaryTools.includes(tool)}
                disabled={blocked}
              >
                <Shapes size={20} />
              </Button>
            </Dropdown>
          </div>
          <input
            ref={upload}
            hidden
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              act(() => importImage(file));
            }}
          />
          <div className="wb-colors" role="toolbar" aria-label="画笔颜色">
            <label className="wb-custom-color" title="自定义颜色">
              <input
                type="color"
                aria-label="自定义颜色"
                value={color}
                onChange={(e) => setColor(e.target.value)}
              />
            </label>
            {colors.map((value) => (
              <button
                key={value}
                type="button"
                aria-label={'颜色 ' + value}
                aria-pressed={color === value}
                style={{ '--wb-swatch': value } as import('react').CSSProperties}
                onClick={() => setColor(value)}
              />
            ))}
          </div>
          {tool === 'stroke' && (
            <div className="wb-line-width">
              <input
                type="range"
                aria-label="画笔粗细"
                title={lineWidth + ' px'}
                min="1"
                max="12"
                value={lineWidth}
                onChange={(e) => setLineWidth(Number(e.target.value))}
              />
            </div>
          )}
          <Button
            className="wb-done"
            type="text"
            aria-label="添加到输入框"
            title={sessionId ? '添加到输入框并允许智能体编辑' : '添加图片到输入框'}
            disabled={blocked || (!sessionId && !content.length)}
            onClick={() => act(() => ask())}
          >
            <Check size={24} />
          </Button>
          {chosen.length > 0 && (
            <div className="wb-context" role="toolbar" aria-label="选中对象">
              <Button
                type="text"
                title="编辑文字"
                aria-label="编辑文字"
                disabled={blocked}
                onClick={() => edit(chosen[0]!.id)}
              >
                <Type size={17} />
              </Button>
              <Button
                type="text"
                title="复制"
                aria-label="复制"
                disabled={blocked}
                onClick={() => act(duplicate)}
              >
                <Copy size={17} />
              </Button>
              <Button
                type="text"
                title="删除"
                aria-label="删除"
                disabled={blocked}
                onClick={() => act(remove)}
              >
                <Trash2 size={17} />
              </Button>
              <Button
                type="text"
                title="锁定 / 解锁"
                aria-label="锁定 / 解锁"
                disabled={blocked}
                onClick={() => act(() => alter((o) => ({ ...o, locked: !o.locked })))}
              >
                <LockKeyhole size={17} />
              </Button>
              {chosen.length > 1 && (
                <>
                  <Button
                    type="text"
                    title="分组"
                    aria-label="分组"
                    disabled={blocked}
                    onClick={() => act(group)}
                  >
                    <Group size={17} />
                  </Button>
                  <Button
                    type="text"
                    title="左对齐"
                    aria-label="左对齐"
                    disabled={blocked}
                    onClick={() =>
                      act(() => alter((o) => ({ ...o, x: Math.min(...chosen.map((n) => n.x)) })))
                    }
                  >
                    <AlignStartVertical size={17} />
                  </Button>
                </>
              )}
            </div>
          )}
          {editing && (
            <div className="wb-text-edit">
              <label htmlFor="wb-edit-text">编辑文字</label>
              <MultilineInput
                id="wb-edit-text"
                autoFocus
                value={editText}
                maxLength={12000}
                onChange={(e) => setEditText(e.target.value)}
                onCompositionStart={() => {
                  composing.current = true;
                }}
                onCompositionEnd={() => {
                  composing.current = false;
                }}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    act(saveText);
                  }
                }}
              />
              <Button type="text" disabled={saving} onClick={() => act(saveText)}>
                保存文字
              </Button>
              <Button type="text" disabled={saving} onClick={() => setEditing(undefined)}>
                取消
              </Button>
            </div>
          )}
          {objectsMenu && (
            <aside className="wb-object-list" aria-label="对象清单">
              {board.objects.map((o) => (
                <button
                  key={o.id}
                  aria-pressed={selected.includes(o.id)}
                  onClick={() => setSelected([o.id])}
                  onDoubleClick={() => edit(o.id)}
                >
                  {o.locked ? '锁定 · ' : ''}
                  {o.text || tools.find((t) => t.key === o.kind)?.label || o.kind}
                </button>
              ))}
            </aside>
          )}
        </div>
      )}
      {history && (
        <aside className="wb-history" aria-label="修改历史">
          <strong>修改历史</strong>
          {board.operations
            .filter((o) => o.before.length || o.after.length)
            .slice(-30)
            .reverse()
            .map((o) => (
              <div key={o.id}>
                <span>
                  {o.source === 'agent' ? '智能体' : '你'} · 修改{' '}
                  {o.after.length || o.before.length} 项 · 版本 {o.version}
                </span>
                <Button
                  type="text"
                  disabled={Boolean(o.revertedBy) || saving}
                  onClick={() =>
                    act(() =>
                      command({
                        action: 'revert',
                        operationId: o.id,
                        key: createClientIdempotencyKey('whiteboard-undo')
                      })
                    )
                  }
                >
                  {o.revertedBy ? '已撤销' : '撤销此修改'}
                </Button>
              </div>
            ))}
        </aside>
      )}
      {notesMenu && !note && (
        <aside className="wb-notes" aria-label="图文笔记目录">
          <Button type="text" aria-label="关闭笔记目录" onClick={() => setNotesMenu(false)}>
            <X size={16} />
          </Button>
          {board.notes.map((n) => (
            <Button
              type="text"
              key={n.id}
              onClick={() => {
                openNote(n.id);
                setNotesMenu(false);
              }}
            >
              {n.title}
            </Button>
          ))}
          <Button type="text" disabled={blocked || !sessionId} onClick={() => act(() => ask(true))}>
            让智能体整理
          </Button>
        </aside>
      )}
    </section>
  );
}
