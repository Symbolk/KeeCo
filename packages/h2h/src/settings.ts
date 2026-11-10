import { personalDataOwnerRef, type PersonalDataOwner } from '@keeco/identity/portable';
import {
  companionSettingsUpdateSchema,
  type CompanionSettings,
  type CompanionSettingsRecord,
  type CompanionSettingsUpdate,
  type CompanionSettingsView,
  type CompanionInformation
} from '@keeco/contracts';

export class CompanionSettingsError extends Error {
  constructor(
    readonly code: string,
    readonly status: number
  ) {
    super(code);
  }
}

/** H2H owns configuration, not identity, resource grants, models or task execution. */
export interface CompanionSettingsStore {
  read(subjectId: string): Promise<CompanionSettingsRecord>;
  save(subjectId: string, input: CompanionSettingsUpdate): Promise<CompanionSettingsRecord>;
}

/** Trusted composition ports. A configured reference is never an authorization decision. */
export interface CompanionRuntimePorts {
  available(subjectId: string): Promise<boolean>;
  model(subjectId: string, selection: CompanionSettings['model']): Promise<string | null>;
  information(subjectId: string, source: CompanionInformation): Promise<boolean>;
  observation(subjectId: string): Promise<boolean>;
  notificationFailure?(subjectId: string): Promise<boolean>;
  notifications(subjectId: string): Promise<CompanionSettings['notifications']['channels']>;
  skill(
    subjectId: string,
    binding: NonNullable<CompanionSettings['home']['skill']>
  ): Promise<{
    installationId: string;
    version: string;
  } | null>;
}

export type CompanionExecutionPolicy = PersonalDataOwner & {
  settingsRevision: number;
  modelId: string;
  information: CompanionInformation[];
  observation: CompanionSettings['observation'];
  notifications: CompanionSettings['notifications'];
  homeSkill: { installationId: string; version: string } | null;
};

export class CompanionSettingsService {
  constructor(
    private readonly store: CompanionSettingsStore,
    private readonly ports: CompanionRuntimePorts | null
  ) {}

  async read(subjectId: string): Promise<CompanionSettingsView> {
    const record = await this.store.read(subjectId);
    // No runtime port is mounted in P1 production. Never imply a worker is running.
    const available = this.ports ? await this.ports.available(subjectId) : false;
    return {
      record,
      systemNotificationFailed:
        (await this.ports?.notificationFailure?.(subjectId).catch(() => false)) ?? false,
      notificationChannels: (await this.ports?.notifications(subjectId).catch(() => [])) ?? [],
      runtime: !available
        ? { state: 'unavailable', reason: 'companion_runtime_not_connected' }
        : { state: record.settings.enabled ? 'configured' : 'disabled', reason: null }
    };
  }

  async save(subjectId: string, body: unknown): Promise<CompanionSettingsView> {
    const input = companionSettingsUpdateSchema.parse(body);
    const current = await this.store.read(subjectId);
    const { notifications: beforeNotifications, ...beforeExecution } = current.settings;
    const { notifications, ...execution } = input.settings;
    // Turning off remains possible after a resource is revoked or a provider disappears.
    // Disabled values are configuration drafts, not a resource grant or activation.
    if (input.settings.enabled) {
      if (JSON.stringify(beforeExecution) !== JSON.stringify(execution))
        await this.resolve(subjectId, input.settings);
      else {
        // Pausing reminders must remain possible when the execution model is unavailable.
        const added = notifications.channels.filter(
          (channel) => !beforeNotifications.channels.includes(channel)
        );
        if (added.length) {
          const available = (await this.ports?.notifications(subjectId)) ?? [];
          if (added.some((channel) => !available.includes(channel)))
            throw new CompanionSettingsError('companion_notification_unavailable', 503);
        }
      }
    }
    const record = await this.store.save(subjectId, input);
    // Return the write receipt even if runtime availability changes after commit.
    const available = (await this.ports?.available(subjectId).catch(() => false)) ?? false;
    return {
      record,
      systemNotificationFailed:
        (await this.ports?.notificationFailure?.(subjectId).catch(() => false)) ?? false,
      notificationChannels: (await this.ports?.notifications(subjectId).catch(() => [])) ?? [],
      runtime: available
        ? { state: record.settings.enabled ? 'configured' : 'disabled', reason: null }
        : { state: 'unavailable', reason: 'companion_runtime_not_connected' }
    };
  }

  /** Resolve immediately before native admission; callers must still use owner enforcement
   * at each read/effect. This is a checked configuration snapshot, never a bearer grant. */
  async prepare(
    subjectId: string,
    expectedRevision: number
  ): Promise<CompanionExecutionPolicy | null> {
    const record = await this.store.read(subjectId);
    if (record.revision !== expectedRevision)
      throw new CompanionSettingsError('companion_settings_conflict', 409);
    if (!record.settings.enabled) return null;
    const resolved = await this.resolve(subjectId, record.settings);
    // A concurrent pause/configuration write invalidates preparation, rather than being
    // quietly ignored. Native admission/effect owners must also enforce this revision.
    if ((await this.store.read(subjectId)).revision !== record.revision)
      throw new CompanionSettingsError('companion_settings_conflict', 409);
    return { ...personalDataOwnerRef(record), settingsRevision: record.revision, ...resolved };
  }

  private async resolve(subjectId: string, settings: CompanionSettings) {
    const ports = this.ports;
    if (!ports || !(await ports.available(subjectId)))
      throw new CompanionSettingsError('companion_runtime_not_connected', 503);
    const modelId = await ports.model(subjectId, settings.model);
    if (!modelId || (settings.model.mode === 'fixed' && modelId !== settings.model.modelId))
      throw new CompanionSettingsError('companion_model_unavailable', 409);
    for (const source of settings.information) {
      if (!(await ports.information(subjectId, source)))
        throw new CompanionSettingsError('companion_information_denied', 403);
    }
    if (settings.observation.mode === 'changes') {
      if (!settings.information.length)
        throw new CompanionSettingsError('companion_information_required', 400);
      if (!(await ports.observation(subjectId)))
        throw new CompanionSettingsError('companion_observation_unavailable', 503);
    }
    if (settings.notifications.channels.length) {
      const channels = await ports.notifications(subjectId);
      if (settings.notifications.channels.some((channel) => !channels.includes(channel)))
        throw new CompanionSettingsError('companion_notification_unavailable', 503);
    }
    let homeSkill: CompanionExecutionPolicy['homeSkill'] = null;
    if (settings.home.enabled) {
      const binding = settings.home.skill!;
      homeSkill = await ports.skill(subjectId, binding);
      if (
        !homeSkill ||
        homeSkill.installationId !== binding.installationId ||
        (binding.strategy === 'fixed' && homeSkill.version !== binding.version)
      )
        throw new CompanionSettingsError('companion_skill_unavailable', 409);
    }
    return {
      modelId,
      information: settings.information,
      observation: settings.observation,
      notifications: settings.notifications,
      homeSkill
    };
  }
}

/** Transport backfill decision, not an Agent/model wakeup loop. Event ingestion is separate. */
export function companionBackfillDue(
  policy: CompanionExecutionPolicy,
  lastSuccessfulCheckAt: number | null,
  now: number
): boolean {
  if (policy.observation.mode !== 'changes' || !policy.information.length) return false;
  if (
    !Number.isFinite(now) ||
    (lastSuccessfulCheckAt !== null && !Number.isFinite(lastSuccessfulCheckAt))
  )
    return false;
  return (
    lastSuccessfulCheckAt === null ||
    now - lastSuccessfulCheckAt >= policy.observation.pollIntervalSeconds * 1000
  );
}

export function companionNotificationAllowed(
  policy: Pick<CompanionExecutionPolicy, 'notifications'>,
  channel: 'in-app' | 'system',
  now: Date
): boolean {
  return (
    policy.notifications.channels.includes(channel) && !companionNotificationsQuiet(policy, now)
  );
}

/** One owner policy for in-app, push, native presentation and the desktop indicator. */
export function companionNotificationsQuiet(
  policy: Pick<CompanionExecutionPolicy, 'notifications'>,
  now: Date
): boolean {
  if (policy.notifications.paused || !Number.isFinite(now.getTime())) return true;
  const quiet = policy.notifications.quietHours;
  if (!quiet) return false;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: quiet.timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(now);
  const time = `${parts.find((part) => part.type === 'hour')!.value}:${parts.find((part) => part.type === 'minute')!.value}`;
  const inside =
    quiet.start < quiet.end
      ? time >= quiet.start && time < quiet.end
      : time >= quiet.start || time < quiet.end;
  return inside;
}
