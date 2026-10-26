import type { SystemCalendarEvent } from '@keeco/contracts';
export interface CalendarCliDriver {
  available: boolean;
  login(
    accountId: string,
    profileId: string,
    signal: AbortSignal,
    onUrl: (url: string) => void
  ): Promise<void>;
  identity(
    accountId: string,
    profileId: string,
    signal?: AbortSignal
  ): Promise<{ openId: string; label: string }>;
  read(
    accountId: string,
    profileId: string,
    from: string,
    to: string,
    signal?: AbortSignal
  ): Promise<{ events: SystemCalendarEvent[]; cancelledIds: string[] }>;
  remove(accountId: string, profileId: string): Promise<void>;
}
