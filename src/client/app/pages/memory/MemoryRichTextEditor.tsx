import { EditorContent, type Editor, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  Bold,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Plus,
  Quote,
  Redo2,
  Strikethrough,
  Undo2
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type MouseEvent
} from 'react';

export type MemoryEditorSaveState = 'idle' | 'editing' | 'saving' | 'saved' | 'error' | 'too-long';

type MemoryRichTextEditorProps = {
  value: string;
  valueKey?: string;
  editable?: boolean;
  ariaLabel: string;
  toolbarAriaLabel: string;
  emptyActionLabel: string;
  onSave: (html: string) => Promise<void>;
  onSaveStateChange: (state: MemoryEditorSaveState) => void;
};

const MAX_LENGTH = 131072;

export function MemoryRichTextEditor({
  value,
  valueKey,
  editable = true,
  ariaLabel,
  toolbarAriaLabel,
  emptyActionLabel,
  onSave,
  onSaveStateChange
}: MemoryRichTextEditorProps) {
  const persistedHTML = useRef('');
  const latestHTML = useRef('');
  const editingRef = useRef(false);
  const saveRef = useRef<(editor: Editor) => Promise<void>>(async () => undefined);
  const onSaveRef = useRef(onSave);
  const [editing, setEditing] = useState(false);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  const setSaveState = useCallback(
    (state: MemoryEditorSaveState) => onSaveStateChange(state),
    [onSaveStateChange]
  );

  const editor = useEditor(
    {
      extensions: [StarterKit],
      content: '',
      editable: false,
      immediatelyRender: false,
      editorProps: {
        attributes: {
          'aria-label': ariaLabel,
          class: 'memory-rich-text-prosemirror',
          role: 'textbox'
        }
      },
      onCreate: ({ editor: instance }) => setEmpty(instance.isEmpty),
      onUpdate: ({ editor: instance }) => {
        latestHTML.current = canonicalHTML(instance);
        setEmpty(instance.isEmpty);
      },
      onBlur: ({ editor: instance, event }) => {
        const next = event.relatedTarget;
        const surface = instance.view.dom.closest('.memory-rich-text-surface');
        if (next instanceof Node && surface?.contains(next)) return;
        void saveRef.current(instance);
      }
    },
    []
  );

  useEffect(() => {
    if (!editor || editingRef.current) return;
    editor.commands.setContent(value, { emitUpdate: false });
    const html = canonicalHTML(editor);
    persistedHTML.current = html;
    latestHTML.current = html;
    setEmpty(editor.isEmpty);
  }, [editor, value, valueKey]);

  const finishEditing = useCallback(
    async (instance: Editor) => {
      if (!editingRef.current) return;
      const draftHTML = latestHTML.current;
      editingRef.current = false;
      setEditing(false);
      instance.setEditable(false);
      instance.commands.setContent(draftHTML, { emitUpdate: false });

      const html = canonicalHTML(instance);
      latestHTML.current = html;
      if (html === persistedHTML.current) {
        setSaveState('idle');
        return;
      }
      if (Array.from(html).length > MAX_LENGTH) {
        setSaveState('too-long');
        return;
      }
      setSaveState('saving');
      try {
        await onSaveRef.current(html);
        persistedHTML.current = html;
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    },
    [setSaveState]
  );

  saveRef.current = finishEditing;

  const beginEditing = () => {
    if (!editor || !editable || editingRef.current) return;
    editingRef.current = true;
    setEditing(true);
    setSaveState('editing');
    editor.setEditable(true);
    editor.commands.focus('end');
  };

  return (
    <div
      className={`memory-rich-text-surface${editing ? ' is-editing' : ''}`}
      onBlurCapture={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        if (editor) void saveRef.current(editor);
      }}
      onClick={beginEditing}
      onKeyDown={(event) => {
        if (!editing && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          beginEditing();
        }
      }}
    >
      {editing && editor ? (
        <MemoryEditorToolbar editor={editor} ariaLabel={toolbarAriaLabel} />
      ) : null}
      <div
        className="memory-rich-text-canvas"
        onInput={(event) => {
          const editableNode = event.currentTarget.querySelector('.ProseMirror');
          if (!(editableNode instanceof HTMLElement)) return;
          latestHTML.current = editableNode.innerHTML;
          setEmpty(!editableNode.textContent?.replace(/\u00a0/g, ' ').trim());
        }}
      >
        <EditorContent editor={editor} />
        {empty && !editing ? (
          <button
            type="button"
            className="memory-rich-text-empty-action"
            aria-label={emptyActionLabel}
            onClick={beginEditing}
          >
            <span>
              <Plus size={16} aria-hidden />
            </span>
            {emptyActionLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function MemoryEditorToolbar({ editor, ariaLabel }: { editor: Editor; ariaLabel: string }) {
  const active = useEditorState({
    editor,
    selector: ({ editor: instance }) => ({
      bold: instance.isActive('bold'),
      italic: instance.isActive('italic'),
      strike: instance.isActive('strike'),
      heading: instance.isActive('heading', { level: 2 }),
      bullet: instance.isActive('bulletList'),
      ordered: instance.isActive('orderedList'),
      quote: instance.isActive('blockquote'),
      canUndo: instance.can().undo(),
      canRedo: instance.can().redo()
    })
  });
  const keepFocus = (event: MouseEvent<HTMLButtonElement>) => event.preventDefault();

  return (
    <div className="memory-rich-text-toolbar" role="toolbar" aria-label={ariaLabel}>
      <ToolButton
        label="加粗"
        active={active.bold}
        onMouseDown={keepFocus}
        onClick={() => editor.chain().focus().toggleBold().run()}
      >
        <Bold size={16} />
      </ToolButton>
      <ToolButton
        label="斜体"
        active={active.italic}
        onMouseDown={keepFocus}
        onClick={() => editor.chain().focus().toggleItalic().run()}
      >
        <Italic size={16} />
      </ToolButton>
      <ToolButton
        label="删除线"
        active={active.strike}
        onMouseDown={keepFocus}
        onClick={() => editor.chain().focus().toggleStrike().run()}
      >
        <Strikethrough size={16} />
      </ToolButton>
      <span aria-hidden />
      <ToolButton
        label="二级标题"
        active={active.heading}
        onMouseDown={keepFocus}
        onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
      >
        <Heading2 size={16} />
      </ToolButton>
      <ToolButton
        label="无序列表"
        active={active.bullet}
        onMouseDown={keepFocus}
        onClick={() => editor.chain().focus().toggleBulletList().run()}
      >
        <List size={16} />
      </ToolButton>
      <ToolButton
        label="有序列表"
        active={active.ordered}
        onMouseDown={keepFocus}
        onClick={() => editor.chain().focus().toggleOrderedList().run()}
      >
        <ListOrdered size={16} />
      </ToolButton>
      <ToolButton
        label="引用"
        active={active.quote}
        onMouseDown={keepFocus}
        onClick={() => editor.chain().focus().toggleBlockquote().run()}
      >
        <Quote size={16} />
      </ToolButton>
      <span aria-hidden />
      <ToolButton
        label="撤销"
        disabled={!active.canUndo}
        onMouseDown={keepFocus}
        onClick={() => editor.chain().focus().undo().run()}
      >
        <Undo2 size={16} />
      </ToolButton>
      <ToolButton
        label="重做"
        disabled={!active.canRedo}
        onMouseDown={keepFocus}
        onClick={() => editor.chain().focus().redo().run()}
      >
        <Redo2 size={16} />
      </ToolButton>
    </div>
  );
}

function ToolButton({
  label,
  active,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      className={active ? 'is-active' : ''}
      aria-label={label}
      title={label}
      {...props}
    >
      {children}
    </button>
  );
}

function canonicalHTML(editor: Editor): string {
  return editor.isEmpty ? '' : editor.getHTML();
}

export function markdownToMemoryEditorHTML(markdown: string): string {
  const source = markdown.replace(/\r\n?/g, '\n');
  if (!source.trim()) return '';
  const lines = source.split('\n');
  const blocks: string[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | undefined;
  let quote: string[] = [];
  let code: { language?: string; lines: string[] } | undefined;

  const flush = () => {
    if (paragraph.length) {
      blocks.push(`<p>${paragraph.map(inlineMarkdown).join('<br>')}</p>`);
      paragraph = [];
    }
    if (list) {
      const tag = list.ordered ? 'ol' : 'ul';
      blocks.push(
        `<${tag}>${list.items.map((item) => `<li><p>${inlineMarkdown(item)}</p></li>`).join('')}</${tag}>`
      );
      list = undefined;
    }
    if (quote.length) {
      blocks.push(`<blockquote><p>${quote.map(inlineMarkdown).join('<br>')}</p></blockquote>`);
      quote = [];
    }
  };

  for (const line of lines) {
    const fence = /^\s*```(.*)$/.exec(line);
    if (code) {
      if (fence) {
        const language = code.language ? ` class="language-${escapeHTML(code.language)}"` : '';
        blocks.push(`<pre><code${language}>${escapeHTML(code.lines.join('\n'))}</code></pre>`);
        code = undefined;
      } else code.lines.push(line);
      continue;
    }
    if (fence) {
      flush();
      code = { language: fence[1].trim() || undefined, lines: [] };
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const level = heading[1].length;
      blocks.push(`<h${level}>${inlineMarkdown(heading[2].trim())}</h${level}>`);
      continue;
    }
    const blockquote = /^\s*>\s?(.*)$/.exec(line);
    if (blockquote) {
      if (paragraph.length || list) flush();
      quote.push(blockquote[1]);
      continue;
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || ordered) {
      if (paragraph.length || quote.length) flush();
      const isOrdered = Boolean(ordered);
      if (list && list.ordered !== isOrdered) flush();
      list ??= { ordered: isOrdered, items: [] };
      list.items.push((bullet?.[1] ?? ordered?.[1] ?? '').trim());
      continue;
    }
    if (list || quote.length) flush();
    paragraph.push(line.trim());
  }
  if (code) {
    const language = code.language ? ` class="language-${escapeHTML(code.language)}"` : '';
    blocks.push(`<pre><code${language}>${escapeHTML(code.lines.join('\n'))}</code></pre>`);
  }
  flush();
  return blocks.join('');
}

export function memoryEditorHTMLToMarkdown(html: string): string {
  if (!html.trim()) return '';
  const container = document.createElement('div');
  container.innerHTML = html;
  const markdown = childrenToMarkdown(container)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return markdown ? `${markdown}\n` : '';
}

const CODE_SENTINEL = '\ue000';

function inlineMarkdown(text: string): string {
  const codes: string[] = [];
  const protectedText = text.replace(/`([^`]+)`/g, (_match, code: string) => {
    codes.push(`<code>${escapeHTML(code)}</code>`);
    return `${CODE_SENTINEL}${codes.length - 1}${CODE_SENTINEL}`;
  });
  return escapeHTML(protectedText)
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '<strong>$2</strong>')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<s>$1</s>')
    .replace(/(?<![\w*])\*(?=\S)([^*]*?\S)\*(?![\w*])/g, '<em>$1</em>')
    .replace(
      new RegExp(`${CODE_SENTINEL}(\\d+)${CODE_SENTINEL}`, 'g'),
      (_match, index: string) => codes[Number(index)]
    );
}

function childrenToMarkdown(node: Node): string {
  return Array.from(node.childNodes).map(nodeToMarkdown).join('');
}

function nodeToMarkdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (!(node instanceof Element)) return '';
  const tag = node.tagName.toLowerCase();
  if (tag === 'p') return `${inlineToMarkdown(node).trim()}\n\n`;
  if (/^h[1-6]$/.test(tag)) {
    return `${'#'.repeat(Number(tag[1]))} ${inlineToMarkdown(node).trim()}\n\n`;
  }
  if (tag === 'ul' || tag === 'ol') {
    return `${Array.from(node.children)
      .map(
        (item, index) =>
          `${tag === 'ol' ? `${index + 1}.` : '-'} ${childrenToMarkdown(item).trim()}`
      )
      .join('\n')}\n\n`;
  }
  if (tag === 'blockquote') {
    return `${childrenToMarkdown(node)
      .trim()
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n')}\n\n`;
  }
  if (tag === 'pre') {
    const code = node.querySelector('code');
    const language = /language-([\w+#-]+)/.exec(code?.className ?? '')?.[1] ?? '';
    return `\`\`\`${language}\n${(code ?? node).textContent ?? ''}\n\`\`\`\n\n`;
  }
  return childrenToMarkdown(node);
}

function inlineToMarkdown(node: Node): string {
  return Array.from(node.childNodes)
    .map((child) => {
      if (child.nodeType === Node.TEXT_NODE) return child.textContent ?? '';
      if (!(child instanceof Element)) return '';
      const inner = inlineToMarkdown(child);
      switch (child.tagName.toLowerCase()) {
        case 'strong':
        case 'b':
          return `**${inner}**`;
        case 'em':
        case 'i':
          return `*${inner}*`;
        case 's':
          return `~~${inner}~~`;
        case 'code':
          return `\`${child.textContent ?? ''}\``;
        case 'br':
          return '\n';
        default:
          return inner;
      }
    })
    .join('');
}

function escapeHTML(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
