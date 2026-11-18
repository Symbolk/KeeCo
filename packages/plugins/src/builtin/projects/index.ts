import type { BuiltinToolContribution } from '../types.js';
import {
  workManagementSpecsFor,
  workManagementToolsFor,
  type WorkManagement
} from '../work-management/index.js';
import { projectContextTools, projectGitTools } from './tools.js';

/**
 * Projects: project CRUD, archive/restore and material
 * management (shared management service), pinned material reads and related
 * session search, and shared revision-bound Git workspace operations.
 */
export const projectManagementSpecs = workManagementSpecsFor('project');

export function projectManagementTools(
  resolve: () => WorkManagement | undefined
): BuiltinToolContribution[] {
  return workManagementToolsFor('project', resolve);
}

export { projectContextTools, projectGitTools };
export type { ProjectCall } from './tools.js';
export type { ProjectGitWorkbenchPort } from './git-workbench-tools.js';
export { LocalProjectFolders, createLocalProjectFoldersPlugin } from './local-folders.js';
export { localPathSearchTool } from './local-path-search.js';

export { PROJECT_APPLICATION_PERMISSIONS } from './application-policy.js';
export type {
  ProjectApplicationGuard,
  ProjectApplicationPermission,
  ProjectApplicationPrincipal
} from './application-policy.js';
