import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@keeco/components/basic/Controls';
import { apiCommand, apiGet } from '@keeco/shared/api/client';
import { createClientIdempotencyKey } from '@keeco/shared/api/idempotency';
import {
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
const message = (e: unknown) => (e instanceof Error ? e.message : '操作未完成，请重试。');
export default function WhiteboardEditor({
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
  const [failed, setFailed] = useState<BoardCommand>();
  const [selected, setSelected] = useState<string[]>([]);
  const [tool, setTool] = useState<DrawingTool>('select');
  const [color, setColor] = useState('#334155');
  const [lineWidth, setLineWidth] = useState(2);
  const [editing, setEditing] = useState<BoardObject>();
  const [editText, setEditText] = useState('');
  const [noteId, setNoteId] = useState<string>();
  const [noteText, setNoteText] = useState('');
  const [noteDirty, setNoteDirty] = useState(false);
  const [history, setHistory] = useState(false);
  const [exportMenu, setExportMenu] = useState(false);
  const [objectsMenu, setObjectsMenu] = useState(false);
  const [titleDraft, setTitleDraft] = useState<string>();
  const composing = useRef(false);
  const upload = useRef<HTMLInputElement>(null);
  const backupInput = useRef<HTMLInputElement>(null);
  const active = useRef(true),
    busy = useRef(false);
  const dirty = useRef(false);
  dirty.current =
    saving || Boolean(failed) || Boolean(editing) || noteDirty || titleDraft !== undefined;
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
        setError('尚有未保存内容，请保存、重试或明确放弃后再关闭标签。');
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
    }).then(() => {});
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
    if (!board || !sessionId) {
      setError('先在当前会话发送一条消息，再邀请智能体编辑白板。');
      return;
    }
    const files = content.length
      ? [new File([await renderPng(content)], `${board.title}-选区.png`, { type: 'image/png' })]
      : [];
    await command({
      action: 'scope',
      sessionId,
      version: board.version,
      ids: content.map((o) => o.id)
    });
    onAsk(
      note
        ? `请将我刚刚分享的白板「${board.title}」内容整理成独立图文笔记，保留重要文字和图示。手写或图片中看不清的地方请标明，不要猜测。`
        : `请和我一起编辑白板「${board.title}」。我已分享${chosen.length ? '选中内容' : '当前白板内容'}，请读取最新内容，在保留原有内容的基础上：`,
      files
    );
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
            <p>把想法写下来，和智能体一起完善。</p>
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
        {!list.length && <p className="wb-subtle">新建后即可开始手写、画图和编辑。</p>}
      </section>
    );
  if (!board)
    return (
      <section className="wb-library">
        <p role={error ? 'alert' : 'status'}>{error || '正在打开白板…'}</p>
      </section>
    );
  return (
    <section
      className="wb-editor"
      aria-label="白板编辑器"
      onKeyDown={(e) => {
        if (
          (e.target as HTMLElement).matches('input,textarea,[contenteditable]') ||
          saving ||
          failed
        )
          return;
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          act(remove);
        }
        if ((e.ctrlKey || e.metaKey) && e.key === 'd') {
          e.preventDefault();
          act(duplicate);
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          const op = [...board.operations]
            .reverse()
            .find((o) => !o.revertedBy && (o.before.length || o.after.length));
          if (op)
            act(() =>
              command({
                action: 'revert',
                operationId: op.id,
                key: createClientIdempotencyKey('whiteboard-undo')
              })
            );
        }
        if (e.key === 'Escape') {
          setSelected([]);
          setTool('select');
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
          {titleDraft === undefined ? (
            <button className="wb-title" onClick={() => setTitleDraft(board.title)}>
              {board.title}
            </button>
          ) : (
            <form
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
              <input
                aria-label="白板名称"
                value={titleDraft}
                maxLength={160}
                onChange={(e) => setTitleDraft(e.target.value)}
              />
              <Button htmlType="submit" type="text">
                保存
              </Button>
              <Button type="text" onClick={() => setTitleDraft(undefined)}>
                取消
              </Button>
            </form>
          )}
          <span role="status">{saving ? '保存中…' : failed ? '未保存' : '已保存'}</span>
        </div>
        <div className="wb-header-actions">
          <Button type="text" onClick={() => setHistory(!history)}>
            历史
          </Button>
          <Button
            type="text"
            disabled={saving || Boolean(failed) || !content.length}
            onClick={() => act(makeNote)}
          >
            整理成笔记
          </Button>
          <Button type="text" onClick={() => setExportMenu(!exportMenu)}>
            导出
          </Button>
        </div>
      </header>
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
      {exportMenu && (
        <div className="wb-options" aria-label="导出白板">
          <span>{chosen.length ? `选中 ${chosen.length} 项` : '整张白板'}</span>
          <Button type="text" onClick={() => act(() => exportPng(content, board.title))}>
            PNG 图片
          </Button>
          <Button type="text" onClick={() => exportBoard(board, content, 'svg')}>
            SVG 矢量图
          </Button>
          <Button type="text" onClick={() => exportBoard(board, content, 'json')}>
            可编辑备份
          </Button>
          <Button
            type="text"
            onClick={() => {
              try {
                printPdf(board.title, boardSvg(content));
              } catch (e) {
                setError(message(e));
              }
            }}
          >
            打印 / 保存 PDF
          </Button>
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
            <textarea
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
            busy={saving || Boolean(failed) || Boolean(editing)}
            commit={commit}
            onEdit={edit}
          />
          <div className="wb-tools" role="toolbar" aria-label="绘图工具">
            {tools.map((t) => (
              <Button
                key={t.key}
                type="text"
                aria-label={t.label}
                title={t.label}
                aria-pressed={tool === t.key}
                onClick={() => setTool(t.key)}
              >
                <t.icon size={18} />
              </Button>
            ))}
            <Button
              type="text"
              aria-label="插入图片"
              title="插入图片"
              disabled={saving}
              onClick={() => upload.current?.click()}
            >
              <ImagePlus size={18} />
            </Button>
            <input
              ref={upload}
              hidden
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                act(() => importImage(f));
              }}
            />
            <input
              type="color"
              aria-label="画笔颜色"
              value={color}
              onChange={(e) => setColor(e.target.value)}
            />
            <input
              type="range"
              aria-label="画笔粗细"
              min="1"
              max="12"
              value={lineWidth}
              onChange={(e) => setLineWidth(Number(e.target.value))}
            />
          </div>
          <div className="wb-context">
            <Button
              type="text"
              disabled={saving || Boolean(failed)}
              onClick={() => act(() => ask())}
            >
              交给智能体
            </Button>
            <Button type="text" onClick={() => setObjectsMenu(!objectsMenu)}>
              对象 {board.objects.length}
            </Button>
            {chosen.length > 0 && (
              <>
                <span>已选 {chosen.length} 项</span>
                <Button type="text" disabled={saving} onClick={() => edit(chosen[0]!.id)}>
                  编辑文字
                </Button>
                <Button type="text" disabled={saving} onClick={() => act(duplicate)}>
                  复制
                </Button>
                <Button type="text" disabled={saving} onClick={() => act(remove)}>
                  删除
                </Button>
                <Button
                  type="text"
                  disabled={saving}
                  onClick={() => act(() => alter((o) => ({ ...o, locked: !o.locked })))}
                >
                  锁定 / 解锁
                </Button>
                {chosen.length > 1 && (
                  <>
                    <Button type="text" disabled={saving} onClick={() => act(group)}>
                      分组
                    </Button>
                    <Button
                      type="text"
                      disabled={saving}
                      onClick={() =>
                        act(() => alter((o) => ({ ...o, x: Math.min(...chosen.map((n) => n.x)) })))
                      }
                    >
                      左对齐
                    </Button>
                  </>
                )}
              </>
            )}
          </div>
          {editing && (
            <div className="wb-text-edit">
              <label htmlFor="wb-edit-text">编辑文字</label>
              <textarea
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
      {board.notes.length > 0 && !note && (
        <footer className="wb-notes">
          <span>图文笔记</span>
          {board.notes.map((n) => (
            <Button type="text" key={n.id} onClick={() => openNote(n.id)}>
              {n.title}
            </Button>
          ))}
          <Button type="text" disabled={saving} onClick={() => act(() => ask(true))}>
            让智能体整理
          </Button>
        </footer>
      )}
    </section>
  );
}
