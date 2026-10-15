import { createContext, useContext, useMemo, useState } from 'react';

/** Browser recovery copies, never file versions or a second filesystem. */
export const EditorDraftScope = createContext<string | undefined>(undefined);
const prefix = 'keeco:editor-draft:v1:';
export function editorDraftKey(scope: string, resource: string) {
  return `${prefix}${JSON.stringify([scope, resource])}`;
}
export function readEditorDraft<T>(scope: string, resource: string): T | undefined {
  const raw = localStorage.getItem(editorDraftKey(scope, resource));
  if (!raw) return undefined;
  let record;
  try {
    record = JSON.parse(raw);
  } catch {
    throw new Error('本地草稿无法读取，恢复记录已保留。请勿清理浏览器数据。');
  }
  if (record?.version !== 1 || !record.data || typeof record.data !== 'object')
    throw new Error('本地草稿无法读取，恢复记录已保留。请勿清理浏览器数据。');
  return record.data as T;
}
export function useEditorDraft<T>(explicitScope?: string) {
  const inheritedScope = useContext(EditorDraftScope);
  const scope = explicitScope ?? inheritedScope;
  const [error, setError] = useState('');
  const store = useMemo(
    () => ({
      enabled: Boolean(scope),
      read(resource: string): T | undefined {
        if (!scope) return undefined;
        return readEditorDraft<T>(scope, resource);
      },
      write(resource: string, data?: T): boolean {
        if (!scope) return false;
        try {
          const key = editorDraftKey(scope, resource);
          if (data) localStorage.setItem(key, JSON.stringify({ version: 1, data }));
          else localStorage.removeItem(key);
          setError('');
          return true;
        } catch {
          setError(
            '无法写入本地恢复草稿（浏览器存储不可用或已满）。修改仍在当前编辑器中，请先保存，不要刷新或关闭。'
          );
          return false;
        }
      }
    }),
    [scope]
  );
  return { store, error };
}
