// The workflow canvas owns the editor packages whose React/context singletons
// must be shared with lazy-loaded authoring surfaces.
export const WORKFLOW_EDITOR_VITE_DEDUPE: string[] = [
  '@flowgram.ai/coze-editor',
  '@coze-editor/editor',
  '@codemirror/state',
  '@codemirror/view'
];
