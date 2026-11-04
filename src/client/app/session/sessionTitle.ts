import { interfaceCopy } from '@keeco/shared/interfaceCopy';

/** Display the retired default name without rewriting historical session data. */
export function sessionTitle(session: { title: string; personalCompanion?: boolean }): string {
  if (session.personalCompanion && session.title.trim() === '考拉') return 'KeeCo';
  return session.title.trim() || interfaceCopy('未命名会话');
}
