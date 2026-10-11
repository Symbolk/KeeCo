import { apiCommand, apiGet } from '@tlaic/shared/api';
export interface PersonalCompanion {
  sessionId: string;
}
export const personalCompanionApi = {
  visit: (timeZone: string, retry = false) =>
    apiCommand<{ status: 'started' | 'skipped' | 'failed'; inputId?: string }>(
      '/api/v1/personal-companion/visit',
      {
        timeZone,
        retry
      }
    ),
  ensure: () => apiCommand<{ companion: PersonalCompanion }>('/api/v1/personal-companion', {}),
  read: () =>
    apiGet<{ companion: PersonalCompanion | null; handoffs: { id: string; title: string }[] }>(
      '/api/v1/personal-companion'
    ),
  handoff: (text: string, submissionToken: string) =>
    apiCommand<{ sessionId: string }>('/api/v1/personal-companion/handoffs', {
      text,
      submissionToken
    })
};
