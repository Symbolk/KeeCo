import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
const transport = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('node:https', () => ({ request: transport.request }));
import { SkillHubClient } from '@keeco/skills';

describe('Skill Hub production HTTPS DNS pinning', () => {
  it('preserves HTTPS authority but supplies only the checked address to socket lookup', async () => {
    const resolveHost = vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]);
    transport.request.mockImplementation((url, options, onResponse) => {
      expect(url.hostname).toBe('hub.example');
      expect(options.agent).toBe(false);
      const one = vi.fn();
      options.lookup('hub.example', {}, one);
      expect(one).toHaveBeenCalledWith(null, '93.184.216.34', 4);
      const all = vi.fn();
      options.lookup('hub.example', { all: true }, all);
      expect(all).toHaveBeenCalledWith(null, [{ address: '93.184.216.34', family: 4 }]);
      const request = Object.assign(new EventEmitter(), {
        write: vi.fn(),
        end() {
          const response = Object.assign(new PassThrough(), { statusCode: 200, headers: {} });
          onResponse(response);
          response.end('package bytes');
        }
      });
      return request;
    });
    const client = new SkillHubClient({
      sources: [{ key: 'community', origin: 'https://hub.example' }],
      credentials: {
        async resolveApiKey() {
          return null;
        }
      },
      resolveHost
    });
    expect((await client.packageArchive('community', 'asset', '1')).bytes).toEqual(
      new TextEncoder().encode('package bytes')
    );
    expect(resolveHost).toHaveBeenCalledTimes(1);
  });
});
