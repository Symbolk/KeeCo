import { describe, expect, it } from 'vitest';
import { configSchema, selectApplicationStorage } from '@keeco/config';

describe('application storage selection', () => {
  const pg = { connectionString: 'postgresql://user@localhost/isolated_test' };
  it('keeps legacy SQLite and PostgreSQL configurations on their existing store', () => {
    expect(
      selectApplicationStorage(configSchema.parse({ personal: { dataRoot: '/isolated/data' } }))
    ).toEqual({ engine: 'sqlite', dataRoot: '/isolated/data' });
    expect(selectApplicationStorage(configSchema.parse({ database: pg })).engine).toBe(
      'postgresql'
    );
  });
  it('refuses two databases or a selected engine without its database', () => {
    for (const input of [
      { storage: { engine: 'sqlite' }, database: pg },
      { storage: { engine: 'postgresql' }, personal: { dataRoot: '/isolated/data' } },
      { personal: { dataRoot: '/isolated/data' }, database: pg },
      { storage: { engine: 'sqlite' } },
      {}
    ])
      expect(() => selectApplicationStorage(configSchema.parse(input))).toThrow();
  });
  it('does not derive storage from identity mode', () => {
    for (const mode of ['local-default', 'managed']) {
      const config = configSchema.parse({
        storage: { engine: 'postgresql' },
        database: pg,
        identity: { mode }
      });
      expect(selectApplicationStorage(config).engine).toBe('postgresql');
    }
  });
});
