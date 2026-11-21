import type { BuiltinToolContribution } from '../types.js';
import {
  workManagementSpecsFor,
  workManagementToolsFor,
  type WorkManagement
} from '../work-management/index.js';

/**
 * Session management: ten operations over the caller's conversations —
 * discovery, metadata, committed message history, execution status, creation,
 * renaming, archive/restore and project assignment.
 */
export const sessionManagementSpecs = workManagementSpecsFor('session');

export function sessionManagementTools(
  resolve: () => WorkManagement | undefined
): BuiltinToolContribution[] {
  return workManagementToolsFor('session', resolve);
}
