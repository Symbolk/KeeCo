import { createContext, useContext, type ReactNode } from 'react';
import type { FileEntry } from './FileEntries';

/** A hosting workspace decides where a file opens; file identity and viewers stay shared. */
const FileOpenContext = createContext<((entry: FileEntry) => boolean | Promise<boolean>) | null>(null);
const ProjectOpenContext = createContext<{
  openProjectFile: (projectId: string, path: string) => void;
  openGit: (projectId: string) => void;
} | null>(null);
export const useFileOpen = () => useContext(FileOpenContext);
export const useProjectOpen = () => useContext(ProjectOpenContext);
export function FileOpenProvider({
  openFile,
  project,
  children
}: {
  openFile: (entry: FileEntry) => boolean | Promise<boolean>;
  project?: {
    openProjectFile: (projectId: string, path: string) => void;
    openGit: (projectId: string) => void;
  };
  children: ReactNode;
}) {
  return (
    <ProjectOpenContext.Provider value={project ?? null}>
      <FileOpenContext.Provider value={openFile}>{children}</FileOpenContext.Provider>
    </ProjectOpenContext.Provider>
  );
}
export function projectFileTabKey(projectId: string, path: string) {
  return `project-file:${projectId}:${path}`;
}
export function fileEntryKey(entry: Pick<FileEntry, 'kind' | 'id'>) {
  return `${entry.kind}:${entry.id}`;
}
