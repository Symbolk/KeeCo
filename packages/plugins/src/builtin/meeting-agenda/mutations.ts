import { z } from 'zod';

const instant = z.iso.datetime({ offset: true });
const timeZone = z
  .string()
  .min(1)
  .max(100)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  });
const time = z.discriminatedUnion('kind', [
  z
    .strictObject({ kind: z.literal('timed'), startsAt: instant, endsAt: instant, timeZone })
    .refine((value) => Date.parse(value.endsAt) > Date.parse(value.startsAt)),
  z
    .strictObject({ kind: z.literal('all-day'), startDate: z.iso.date(), endDate: z.iso.date() })
    .refine((value) => value.endDate > value.startDate)
]);
export const agendaEventChangesSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(500).optional(),
    time: time.optional(),
    location: z
      .strictObject({
        name: z.string().trim().min(1).max(512),
        address: z.string().trim().min(1).max(255).optional()
      })
      .optional()
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined));

/** A caller's observed version is a conflict precondition, never authority or a
 * claim of a remote atomic compare-and-swap. Correlation belongs to the original ledger. */
export const agendaEventMutationSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('update'),
    commandKey: z.string().min(1).max(200),
    expectedRevisionAt: z.iso.datetime(),
    changes: agendaEventChangesSchema
  }),
  z.strictObject({
    kind: z.literal('delete'),
    commandKey: z.string().min(1).max(200),
    expectedRevisionAt: z.iso.datetime()
  })
]);
export type AgendaEventMutation = z.infer<typeof agendaEventMutationSchema>;
export interface AgendaEventWriteReceipt {
  runId: string;
  /** Original execution correlation, including native tool:<key> references. */
  callId: string;
  outcome: 'updated' | 'deleted';
}

export function agendaWriteUnconfirmed() {
  const message = '日程操作结果尚未确认，请先同步并核对原日程。';
  return Object.assign(new Error(message), {
    code: 'agenda_write_unconfirmed',
    statusCode: 503,
    agendaPublicMessage: message
  });
}
