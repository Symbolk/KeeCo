import type {
  ProjectCatalogView,
  ProjectFileEntry,
  ProjectFileView,
  ProjectFileRead,
  ProjectMaterialView,
  ProjectView,
  ProjectWorkspaceStateView
} from '@keeco/contracts';
import { apiGet, apiCommand } from '@keeco/shared/api';
import type { FileEntry } from '../workspace/FileEntries';
export const listProjects = () => apiGet<ProjectCatalogView>('/api/v1/projects');
export const getProject = (id: string) =>
  apiGet<{ project: ProjectView }>('/api/v1/projects/' + encodeURIComponent(id));
export const createProject = (body: { name: string; description: string; commandKey: string }) =>
  apiCommand<{ project: ProjectView }>('/api/v1/projects', body);
export const updateProject = (
  project: ProjectView,
  changes: Partial<Pick<ProjectView, 'name' | 'description' | 'lifecycle'>>
) =>
  apiCommand<{ project: ProjectView }>(
    '/api/v1/projects/' + encodeURIComponent(project.id) + '/update',
    {
      expectedRevision: project.revision,
      name: project.name,
      description: project.description,
      lifecycle: project.lifecycle,
      ...changes
    }
  );
export const listProjectSessions = (id: string) =>
  apiGet<{
    sessions: {
      id: string;
      title: string;
      lifecycle: string;
      revision: number;
      updatedAt: string;
    }[];
  }>('/api/v1/projects/' + encodeURIComponent(id) + '/sessions');
/** Version-pinned materials explicitly added to an owned project. */
export const listProjectMaterials = (id: string) =>
  apiGet<{ materials: ProjectMaterialView[] }>(
    '/api/v1/projects/' + encodeURIComponent(id) + '/materials'
  );
export const addProjectMaterial = (id: string, documentId: string, commandKey: string) =>
  apiCommand<{ material: ProjectMaterialView }>(
    '/api/v1/projects/' + encodeURIComponent(id) + '/materials',
    { documentId, commandKey }
  );
export const removeProjectMaterial = (id: string, materialId: string) =>
  apiCommand(
    '/api/v1/projects/' +
      encodeURIComponent(id) +
      '/materials/' +
      encodeURIComponent(materialId) +
      '/remove'
  );
/** Document candidates for the material picker come from the real file workspace. */
export const listDocumentFiles = (query: string, signal: AbortSignal) =>
  apiGet<{ data: FileEntry[] }>('/api/v1/files', {
    query: { type: 'document', query: query || undefined },
    signal
  });
export const assignSessionProject = (
  id: string,
  projectId: string | null,
  expectedRevision: number
) =>
  apiCommand('/api/v1/sessions/' + encodeURIComponent(id) + '/project', {
    projectId,
    expectedRevision
  });
export const projectHref = (id: string) => '/session?project=' + encodeURIComponent(id);
export const announceProjectsChanged = () =>
  window.dispatchEvent(new Event('keeco-projects-changed'));
/** Project file workspace (Phase 3): one-level listings and paginated reads. */
export const listProjectFiles = (id: string, prefix?: string) =>
  apiGet<{ prefix: string; entries: ProjectFileEntry[]; truncated: boolean }>(
    '/api/v1/projects/' + encodeURIComponent(id) + '/files',
    { query: { prefix: prefix || undefined } }
  );
export const readProjectFile = (id: string, path: string, offset = 0, expectedVersion?: number) =>
  apiGet<ProjectFileRead>('/api/v1/projects/' + encodeURIComponent(id) + '/files/entry', {
    query: { path, offset, expectedVersion: expectedVersion }
  });
export const writeProjectFile = (
  id: string,
  path: string,
  content: string,
  expectedVersion: number
) =>
  apiCommand<{ file: ProjectFileView }>(`/api/v1/projects/${encodeURIComponent(id)}/files/write`, {
    path,
    content,
    expectedVersion
  });
/** Execution workspace panel: recorded state, live diff, history readback. */
export type ProjectWorkspaceStatus = {
  branch: string | null;
  dirtyFiles: number;
  entries: string[];
  entriesTruncated: boolean;
  exitCode: number | null;
};
export const getProjectWorkspace = (id: string) =>
  apiGet<{ state: ProjectWorkspaceStateView | null; status: ProjectWorkspaceStatus }>(
    '/api/v1/projects/' + encodeURIComponent(id) + '/workspace'
  );
export const getProjectWorkspaceDiff = (id: string, path?: string, staged = false) =>
  apiGet<{ exitCode: number | null; patch: string; truncated: boolean; totalBytes: number }>(
    '/api/v1/projects/' + encodeURIComponent(id) + '/workspace/diff',
    { query: { path: path || undefined, staged } }
  );
export const getProjectWorkspaceLog = (id: string, limit = 20) =>
  apiGet<{ exitCode: number | null; entries: string[] }>(
    '/api/v1/projects/' + encodeURIComponent(id) + '/workspace/log',
    { query: { limit } }
  );
