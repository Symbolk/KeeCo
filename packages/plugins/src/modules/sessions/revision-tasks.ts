import { z } from 'zod';
import type { RunRecord } from '@keeco/agent-runtime';

export { sessionToolContext as delegationToolContext } from '../tool-context.js';

const version = z.number().int().positive().optional();
const range = z
  .strictObject({
    offset: z.number().int().nonnegative(),
    length: z.number().int().positive().max(50000)
  })
  .optional();
export const delegationSourceSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('project-file'),
    path: z.string().min(1).max(1000),
    version,
    range
  }),
  z.strictObject({ kind: z.literal('office-document'), documentId: z.uuidv7(), version, range })
]);

export type DelegationSource = z.infer<typeof delegationSourceSchema>;
export interface RevisionTaskSpec {
  task: string;
  sources: DelegationSource[];
  dependsOn: string[];
}
export interface RevisionTaskResult {
  id: string;
  state: string;
  result: unknown;
  resultValid: boolean | null;
  failure: { code: string; message: string } | null;
}
export interface RevisionTasks {
  beforePublish(run: RunRecord): Promise<void>;
  submit(
    run: RunRecord,
    callId: string,
    spec: RevisionTaskSpec
  ): Promise<{ delegationId: string; state: string; childRunId: string | null }>;
  results(run: RunRecord): Promise<{ attempts: ReadonlySet<string>; tasks: RevisionTaskResult[] }>;
}
