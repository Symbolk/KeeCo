import type { RuntimePluginManagementEntry } from '../../composition/control.js';
import { memoryManagement as declaration } from './public.js';
export const memoryManagement = declaration satisfies RuntimePluginManagementEntry;
export { memoryProjection } from './public.js';
