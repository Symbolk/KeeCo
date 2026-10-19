import { z } from 'zod';
import type { CapabilityDefinition } from '../permissions/index.js';

/** Shared with discovery, dispatch and approval matching. */
export const directorySearchSchema = z.strictObject({
  query: z.string().trim().max(1000).default(''),
  offset: z.number().int().min(0).max(100000).default(0),
  limit: z.number().int().min(1).max(50).default(20)
});

/** Module-owned catalogue entries; the host merges these into its one catalogue. */
export const directoryCapabilityDefinitions = [
  {
    id: 'organization.people.search',
    title: '查找同事',
    description: '按姓名或邮箱查询有权企业中的成员。',
    domain: '通讯录',
    delegated: true
  },
  {
    id: 'organization.teams.search',
    title: '查找团队',
    description: '查询有权企业的团队。',
    domain: '通讯录',
    delegated: true
  }
] as const satisfies readonly CapabilityDefinition[];

export const directoryCapabilityIds = directoryCapabilityDefinitions.map(
  (definition) => definition.id
);
