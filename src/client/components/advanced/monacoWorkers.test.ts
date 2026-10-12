import { expect, it, vi } from 'vitest';
import { installMonacoWorkers, monacoWorkerKind } from './monacoWorkers';

vi.mock('monaco-yaml', () => ({ configureMonacoYaml: vi.fn() }));
vi.mock('monaco-editor/esm/vs/editor/editor.worker?worker', () => ({
  default: class {
    kind = 'editor';
  }
}));
vi.mock('monaco-editor/esm/vs/language/css/css.worker?worker', () => ({
  default: class {
    kind = 'css';
  }
}));
vi.mock('monaco-editor/esm/vs/language/html/html.worker?worker', () => ({
  default: class {
    kind = 'html';
  }
}));
vi.mock('monaco-editor/esm/vs/language/json/json.worker?worker', () => ({
  default: class {
    kind = 'json';
  }
}));
vi.mock('monaco-editor/esm/vs/language/typescript/ts.worker?worker', () => ({
  default: class {
    kind = 'typescript';
  }
}));
vi.mock('monaco-yaml/yaml.worker?worker', () => ({
  default: class {
    kind = 'yaml';
  }
}));

it('routes language-service labels to their own Monaco workers', () => {
  expect(monacoWorkerKind('typescript')).toBe('typescript');
  expect(monacoWorkerKind('javascript')).toBe('typescript');
  expect(monacoWorkerKind('scss')).toBe('css');
  expect(monacoWorkerKind('html')).toBe('html');
  expect(monacoWorkerKind('json')).toBe('json');
  expect(monacoWorkerKind('yaml')).toBe('yaml');
  expect(monacoWorkerKind('plaintext')).toBe('editor');

  installMonacoWorkers({} as Parameters<typeof installMonacoWorkers>[0]);
  const environment = window as Window & {
    MonacoEnvironment?: { getWorker(moduleId: string, label: string): { kind: string } };
  };
  expect(environment.MonacoEnvironment?.getWorker('', 'typescript').kind).toBe('typescript');
  expect(environment.MonacoEnvironment?.getWorker('', 'yaml').kind).toBe('yaml');
  expect(environment.MonacoEnvironment?.getWorker('', 'plaintext').kind).toBe('editor');
});
