import type { AgendaReminderBatch, AgendaReminderReceipt } from '@keeco/contracts';
import type { AgendaService } from './service.js';

export interface AgendaReminderPort {
  account: () => Promise<string | null>;
  sync: (batch: AgendaReminderBatch) => Promise<AgendaReminderReceipt>;
}
/** One in-flight synchronization, scoped to the installed Cordis plugin lifetime. */
export function startAgendaReminderPump(service: AgendaService, port: AgendaReminderPort) {
  let stopped = false;
  let disposal: Promise<void> | undefined;
  let flight: Promise<void> | undefined;
  const clear = () =>
    port.sync({ accountId: null, reminders: [] }).then(
      () => {},
      () => {}
    );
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
        await service.syncReminders(accountId, port.sync);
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
