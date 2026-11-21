import type { AgendaReminderBatch, AgendaReminderReceipt } from '@keeco/contracts';
import type { AgendaInvocation, AgendaService } from './service.js';

export interface AgendaReminderPort {
  account: () => Promise<string | null>;
  sync: (batch: AgendaReminderBatch) => Promise<AgendaReminderReceipt>;
}
/** One in-flight synchronization, scoped to the installed Cordis plugin lifetime. */
export function startAgendaReminderPump(
  service: AgendaService,
  port: AgendaReminderPort,
  invocation?: () => Promise<AgendaInvocation>
) {
  let stopped = false;
  let disposal: Promise<void> | undefined;
  let flight: Promise<void> | undefined;
  const clear = () =>
    port.sync({ accountId: null, reminders: [] }).then(
      () => {},
      () => {}
    );
  const requireCurrent = async (accountId: string) => {
    if (stopped) throw new Error('agenda_reminder_pump_stopped');
    const current = await port.account();
    if (stopped || current !== accountId) throw new Error('agenda_reminder_owner_changed');
  };
  function tick(): Promise<void> {
    if (stopped) return Promise.resolve();
    if (flight) return flight;
    flight = (async () => {
      try {
        const accountId = await port.account();
        if (stopped || !accountId) {
          await clear();
          return;
        }
        const current = invocation ? service.forInvocation(await invocation()) : service;
        await requireCurrent(accountId);
        await current.syncReminders(
          accountId,
          async (batch) => {
            // Cleanup must remain possible after stop or loss of the active owner.
            if (batch.accountId === null) return port.sync(batch);
            if (batch.accountId !== accountId) throw new Error('agenda_reminder_owner_changed');
            await requireCurrent(accountId);
            const receipt = await port.sync(batch);
            // A send already handed to the OS cannot be recalled here. Drain it,
            // then reject a stale acknowledgement and let the original cleanup run.
            await requireCurrent(accountId);
            return receipt;
          },
          () => requireCurrent(accountId)
        );
      } catch {
        await clear();
      }
    })().finally(() => {
      flight = undefined;
    });
    return flight;
  }
  const interval = setInterval(() => void tick(), 15_000);
  interval.unref();
  void tick();
  return {
    tick,
    dispose() {
      if (disposal) return disposal;
      stopped = true;
      clearInterval(interval);
      disposal = (async () => {
        await flight;
        await clear();
      })();
      return disposal;
    }
  };
}
