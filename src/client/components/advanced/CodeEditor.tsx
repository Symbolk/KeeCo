import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import type { EditorProps } from '@monaco-editor/react';
import { lazy, Suspense } from 'react';
import { theme } from '../basic';
import { useThemeRevision } from '../basic/useThemeRevision';
import { installMonacoWorkers } from './monacoWorkers';

// Every embedded code editor uses the installed runtime, including offline pages.
const Editor = lazy(() => import('./CodeEditorRuntime'));
export type { BeforeMount, OnMount, EditorProps } from '@monaco-editor/react';
export interface CodeEditorProps extends Omit<EditorProps, 'theme' | 'options'> {
  options?: Omit<
    NonNullable<EditorProps['options']>,
    'theme' | 'fontSize' | 'fontFamily' | 'fontWeight' | 'lineHeight' | 'padding'
  >;
}
export default function CodeEditor({ beforeMount, options, ...props }: CodeEditorProps) {
  useThemeRevision();
  const { token } = theme.useToken();
  const dark = document.documentElement.classList.contains('theme-dark');
  return (
    <Suspense
      fallback={
        <StatusNotice as="span" tone="loading" role="status">
          加载编辑器…
        </StatusNotice>
      }
    >
      <Editor
        {...props}
        theme={dark ? 'vs-dark' : 'vs'}
        beforeMount={(runtime) => {
          installMonacoWorkers(runtime);
          beforeMount?.(runtime);
        }}
        options={{
          automaticLayout: true,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          wordWrap: 'on',
          ...options,
          fontSize: token.fontSize,
          lineHeight: Math.round(token.fontSize * token.lineHeight),
          padding: { top: token.paddingSM, bottom: token.paddingSM }
        }}
      />
    </Suspense>
  );
}
