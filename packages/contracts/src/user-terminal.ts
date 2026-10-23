import { z } from 'zod';

const id = z.uuid();
export const terminalTargetSchema = z
  .object({
    sessionId: id.optional(),
    projectId: id.optional()
  })
  .strict();
export type TerminalTarget = z.infer<typeof terminalTargetSchema>;
export const terminalCreateSchema = terminalTargetSchema
  .extend({
    requestKey: z.string().min(1).max(160),
    shell: z.string().min(1).max(4096)
  })
  .strict();
export const terminalOperationSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('read'),
      after: z.number().int().min(0).optional(),
      lease: z.string().max(128).optional()
    })
    .strict(),
  z.object({ action: z.literal('attach'), takeControl: z.boolean() }).strict(),
  z.object({ action: z.literal('detach'), lease: z.string().max(128) }).strict(),
  z
    .object({ action: z.literal('write'), lease: z.string().max(128), data: z.string().max(16384) })
    .strict(),
  z
    .object({
      action: z.literal('resize'),
      lease: z.string().max(128),
      cols: z.number().int().min(2).max(300),
      rows: z.number().int().min(1).max(100)
    })
    .strict(),
  z
    .object({
      action: z.literal('rename'),
      title: z
        .string()
        .trim()
        .min(1)
        .max(80)
        // Reject terminal control characters in persisted display names.
        // eslint-disable-next-line no-control-regex
        .regex(/^[^\x00-\x1f\x7f]+$/)
    })
    .strict(),
  z.object({ action: z.literal('close') }).strict()
]);
export type TerminalOperation = z.infer<typeof terminalOperationSchema>;
export interface UserTerminalInfo extends TerminalTarget {
  id: string;
  title: string;
  shell: string;
  directory: string;
  state: 'running' | 'exited' | 'closing' | 'close-failed' | 'closed';
  exitCode: number | null;
  cols: number;
  rows: number;
}
export interface UserTerminalFrame {
  info: UserTerminalInfo;
  sequence: number;
  writable: boolean;
  frame: { type: 'snapshot' | 'data'; data: string } | null;
}
export interface UserTerminalEnvironment {
  available: boolean;
  reason?: string;
  directory?: string;
  shells: { path: string; name: string }[];
}
