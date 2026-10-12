import Editor, { loader, type BeforeMount, type OnMount } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import { useEffect, useRef, useState } from 'react';
import { installMonacoWorkers } from '@keeco/components/advanced/monacoWorkers';
import { useThemeRevision } from '@keeco/components/basic/useThemeRevision';

// The Office editor is lazy loaded; use its installed runtime rather than the
// wrapper's default CDN loader, so opening saved source works offline too.
loader.config({ monaco });

type MonacoEditor = Parameters<OnMount>[0];
type MonacoDisposable = { dispose(): void };

export interface CodeEditorFocus {
  start: number;
  end: number;
  sequence: number;
}

interface Props {
  documentId: string;
  version: number;
  windowStart: number;
  name: string;
  value: string;
  readOnly: boolean;
  focusRange?: CodeEditorFocus;
  onChange: (value: string) => void;
  onSelection: (start: number, end: number) => void;
}

const CODE_LANGUAGES: Record<string, string> = {
  c: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  cs: 'csharp',
  css: 'css',
  go: 'go',
  h: 'cpp',
  hpp: 'cpp',
  html: 'html',
  htm: 'html',
  java: 'java',
  js: 'javascript',
  jsx: 'javascript',
  json: 'json',
  kt: 'kotlin',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  sh: 'shell',
  sql: 'sql',
  ts: 'typescript',
  tsx: 'typescript',
  xml: 'xml',
  yaml: 'yaml',
  yml: 'yaml'
};

export function officeCodeLanguage(name: string): string {
  const extension = name.toLowerCase().split('.').at(-1) ?? '';
  return CODE_LANGUAGES[extension] ?? 'plaintext';
}

const prepareMonaco: BeforeMount = installMonacoWorkers;

export function OfficeCodeEditor({
  documentId,
  version,
  windowStart,
  name,
  value,
  readOnly,
  focusRange,
  onChange,
  onSelection
}: Props) {
  useThemeRevision();
  const theme = document.documentElement.classList.contains('theme-dark') ? 'vs-dark' : 'vs';
  const [editor, setEditor] = useState<MonacoEditor | null>(null);
  const listener = useRef<MonacoDisposable | null>(null);
  const onSelectionRef = useRef(onSelection);
  onSelectionRef.current = onSelection;

  useEffect(() => () => listener.current?.dispose(), []);

  useEffect(() => {
    if (!editor || !focusRange) return;
    const model = editor.getModel();
    if (!model) return;
    const start = model.getPositionAt(focusRange.start);
    const end = model.getPositionAt(focusRange.end);
    editor.setSelection({
      startLineNumber: start.lineNumber,
      startColumn: start.column,
      endLineNumber: end.lineNumber,
      endColumn: end.column
    });
    const selection = editor.getSelection();
    if (selection) editor.revealRangeInCenter(selection);
    editor.focus();
  }, [editor, focusRange]);

  const modelPath = `office/${encodeURIComponent(documentId)}/v${version}/window-${windowStart}/${encodeURIComponent(name)}`;
  const mount: OnMount = (instance) => {
    listener.current?.dispose();
    listener.current = instance.onDidChangeCursorSelection(() => {
      const selection = instance.getSelection();
      const model = instance.getModel();
      if (!selection || !model) return;
      onSelectionRef.current(
        model.getOffsetAt(selection.getStartPosition()),
        model.getOffsetAt(selection.getEndPosition())
      );
    });
    setEditor(instance);
  };

  return (
    <div className="office-code-editor" aria-label="代码文档编辑器">
      <div className="office-code-editor-viewport">
        <Editor
          beforeMount={prepareMonaco}
          onMount={mount}
          path={modelPath}
          language={officeCodeLanguage(name)}
          theme={theme}
          value={value}
          keepCurrentModel={false}
          loading={<span className="office-code-editor-loading">正在载入代码编辑器…</span>}
          options={{
            ariaLabel: '编辑文档原文',
            automaticLayout: true,
            readOnly,
            domReadOnly: readOnly,
            lineNumbers: 'on',
            minimap: { enabled: false },
            folding: true,
            scrollBeyondLastLine: false,
            fontSize: 13,
            lineHeight: 21,
            tabSize: 2,
            insertSpaces: true,
            detectIndentation: false,
            wordWrap: 'off',
            padding: { top: 16, bottom: 16 }
          }}
          onChange={(next) => onChange(next ?? '')}
        />
      </div>
    </div>
  );
}
