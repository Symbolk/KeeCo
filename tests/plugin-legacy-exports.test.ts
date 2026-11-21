import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';

it('keeps the catalog, individual modules and legacy client entry points resolvable', () => {
  for (const [oldPath, activePath] of [
    ['builtin', 'catalog'],
    ['builtin/browser', 'browser'],
    ['builtin/office/portable', 'documents/portable'],
    ['builtin/connections/feishu/client', 'feishu/client'],
    [
      'builtin/connections/client/AppStoreCredentialReferenceField',
      'connections/client/CredentialReferenceField'
    ]
  ] as const) {
    const target = import.meta.resolve('@keeco/plugins/' + oldPath);
    expect(target).toBe(import.meta.resolve('@keeco/plugins/' + activePath));
    expect(existsSync(new URL(target))).toBe(true);
  }
});
