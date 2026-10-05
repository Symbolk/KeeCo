import type { BeforeMount } from '@monaco-editor/react';
import { configureMonacoYaml } from 'monaco-yaml';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import CssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker';
import HtmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker';
import JsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';
import TypeScriptWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';
import YamlWorker from 'monaco-yaml/yaml.worker?worker';

type WorkerKind = 'editor' | 'typescript' | 'css' | 'html' | 'json' | 'yaml';

export function monacoWorkerKind(label: string): WorkerKind {
  if (label === 'typescript' || label === 'javascript') return 'typescript';
  if (label === 'css' || label === 'scss' || label === 'less') return 'css';
  if (label === 'html' || label === 'handlebars' || label === 'razor') return 'html';
  if (label === 'json') return 'json';
  if (label === 'yaml') return 'yaml';
  return 'editor';
}

function createMonacoWorker(label: string): Worker {
  switch (monacoWorkerKind(label)) {
    case 'typescript':
      return new TypeScriptWorker();
    case 'css':
      return new CssWorker();
    case 'html':
      return new HtmlWorker();
    case 'json':
      return new JsonWorker();
    case 'yaml':
      return new YamlWorker();
    default:
      return new EditorWorker();
  }
}

let yamlLanguageConfigured = false;

export const installMonacoWorkers: BeforeMount = (monaco) => {
  const monacoWindow = window as Window & {
    MonacoEnvironment?: { getWorker(_moduleId: string, label: string): Worker };
  };
  monacoWindow.MonacoEnvironment = {
    ...monacoWindow.MonacoEnvironment,
    getWorker: (_moduleId, label) => createMonacoWorker(label)
  };
  if (!yamlLanguageConfigured) {
    configureMonacoYaml(monaco, {
      enableSchemaRequest: false,
      completion: true,
      hover: true,
      validate: true,
      format: { enable: true },
      yamlVersion: '1.2'
    });
    yamlLanguageConfigured = true;
  }
};
