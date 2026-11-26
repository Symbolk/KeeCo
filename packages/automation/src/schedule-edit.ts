import { nextOccurrence, normalizeSchedule } from './contracts/schedule.js';
import {
  canonical,
  definitionOf,
  type TaskCommand,
  type AutomationTask,
  type TaskDefinition
} from './types.js';

interface EditPlan {
  next: Date | null;
  reset: boolean;
  snapshot?: { through: Date; input: TaskDefinition };
}

/** Called with the current locked (PG) or compare-and-swap protected (SQLite) task. */
export function planScheduleEdit(
  current: AutomationTask | undefined,
  definition: TaskDefinition,
  now: Date
): EditPlan {
  if (!definition.enabled) return { next: null, reset: true };
  const previous = current && normalizeSchedule(current.schedule);
  const schedule = definition.schedule; // applyCommand already normalized it
  const sameSchedule =
    previous?.kind === 'once' && schedule.kind === 'once'
      ? previous.runAt === schedule.runAt
      : canonical(previous) === canonical(schedule);
  if (!current?.enabled || !sameSchedule)
    return { next: nextOccurrence(schedule, now), reset: true };

  const next = current.nextDueAt ? new Date(current.nextDueAt) : null;
  const plan: EditPlan = { next, reset: false };
  if (!next || next > now) return plan;
  const input = definitionOf(current);
  if (canonical(input) !== canonical(definition)) {
    // All edits between the same two ticks share a boundary. The first old
    // definition wins; no edit needs to enumerate a long backlog.
    const future = nextOccurrence(schedule, now);
    plan.snapshot = {
      through: future ? new Date(future.getTime() - 1) : next,
      input
    };
  }
  return plan;
}

/** Materializing a one-shot disables the timer while its occurrence can still be running. */
export function shouldStopRuns(task: AutomationTask, command: TaskCommand): boolean {
  if (task.enabled) return false;
  const alreadyFired =
    task.schedule.kind === 'once' &&
    !!task.lastRunAt &&
    Date.parse(task.lastRunAt) === Date.parse(task.schedule.runAt!);
  const requestedPause =
    !command.enabled && (!command.patchFields || command.patchFields.includes('enabled'));
  return !alreadyFired || requestedPause;
}
