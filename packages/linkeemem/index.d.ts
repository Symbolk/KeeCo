/** The host store returns its committed revision and idempotency receipt. */
export function saveDocument<T extends { id: string }>(
  scope: 'global' | 'profile',
  profile: string | null,
  text: string,
  commit: (scope: 'global' | 'profile', profile: string | null, content: string) => Promise<T>
): Promise<T>;
export function forgetDocument<T extends { id: string }>(
  key: string,
  commit: (key: string, hard: boolean) => Promise<T>
): Promise<T>;
export function recallDocuments(
  query: string,
  materials: readonly { readonly key: string; readonly text: string }[]
): Promise<string[]>;
