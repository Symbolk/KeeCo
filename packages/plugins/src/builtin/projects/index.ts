import type { BuiltinToolContribution } from '../types.js';
import {
  workManagementSpecsFor,
  workManagementToolsFor,
  type WorkManagement
} from '../work-management/index.js';
import { projectContextTools, projectGitTools } from './tools.js';

/**
 * Projects: fifteen operations — project CRUD, archive/restore and material
 * management (shared management service), pinned material reads and related
 * session search, and the four `project.git.*` workspace read/commit calls.
 */
export const projectManagementSpecs = workManagementSpecsFor('project');

export function projectManagementTools(
  resolve: () => WorkManagement | undefined
): BuiltinToolContribution[] {
  return workManagementToolsFor('project', resolve);
}

export { projectContextTools, projectGitTools };
export { LocalProjectFolders, createLocalProjectFoldersPlugin } from './local-folders.js';
