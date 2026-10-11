import { apiCommand, apiGet } from '@tlaic/shared/api';
export interface PersonalCompanion {
  sessionId: string;
  autoRemember: boolean;
  revision: number;
  greeting: string;
}
export const personalCompanionApi = {
  visit: (timeZone: string) =>
    apiCommand<{ greeting: { text: string; day: string } }>('/api/v1/personal-companion/visit', {
      timeZone
    }),
  ensure: () => apiCommand<{ companion: PersonalCompanion }>('/api/v1/personal-companion', {}),
  read: () =>
    apiGet<{ companion: PersonalCompanion | null; handoffs: { id: string; title: string }[] }>(
      '/api/v1/personal-companion'
    ),
  configure: (autoRemember: boolean, expectedRevision: number) =>
    apiCommand<{ companion: PersonalCompanion }>('/api/v1/personal-companion/settings', {
      autoRemember,
      expectedRevision
    }),
  handoff: (text: string, submissionToken: string) =>
    apiCommand<{ sessionId: string }>('/api/v1/personal-companion/handoffs', {
      text,
      submissionToken
    })
};
