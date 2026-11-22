import {
  createContext,
  useContext,
  useState,
  type ReactNode,
  type Dispatch,
  type SetStateAction
} from 'react';
import type { FileEntry } from './FileEntries';

export type CatalogClipboard = { items: FileEntry[]; cut: boolean } | undefined;
type ClipboardState = [CatalogClipboard, Dispatch<SetStateAction<CatalogClipboard>>];
const Clipboard = createContext<ClipboardState | null>(null);
export function FileCatalogClipboardProvider({ children }: { children: ReactNode }) {
  return <Clipboard.Provider value={useState<CatalogClipboard>()}>{children}</Clipboard.Provider>;
}
export function useCatalogClipboard(): ClipboardState {
  const shared = useContext(Clipboard);
  const local = useState<CatalogClipboard>();
  return shared ?? local;
}
