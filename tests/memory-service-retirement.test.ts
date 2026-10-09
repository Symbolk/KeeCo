import { describe, expect, it } from 'vitest';
import { configSchema } from '@keeco/config';

describe('standalone memory service composition', () => {
  it.each(['tl-memory', 'tl-memory-svc', 'openviking'])(
    'rejects obsolete connection configuration for %s',
    (provider) => {
      const result = configSchema.safeParse({
        memoryWorkbench: { provider, baseUrl: 'http://legacy.invalid' }
      });
      expect(result.success).toBe(false);
      if (!result.success)
        expect(result.error.issues).toContainEqual(
          expect.objectContaining({ code: 'unrecognized_keys', keys: ['memoryWorkbench'] })
        );
    }
  );
});
