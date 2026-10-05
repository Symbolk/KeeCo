import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiResponse } from '@tlaic/shared/api';
import { readSessionResourceText } from './sessionApi';

vi.mock('@tlaic/shared/api', () => ({
  apiResponse: vi.fn(),
  apiCommand: vi.fn(),
  apiGet: vi.fn(),
  apiRequest: vi.fn(),
  apiErrorFromResponse: vi.fn(async () => new Error('access denied'))
}));
afterEach(() => vi.resetAllMocks());
describe('pinned source reads', () => {
  it('retains the revision and cancellation signal, decoding stored UTF-16 as well as UTF-8', async () => {
    const signal = new AbortController().signal;
    vi.mocked(apiResponse).mockResolvedValue(
      new Response(new Uint8Array([255, 254, 65, 0, 13, 0, 10, 0]))
    );
    expect(await readSessionResourceText('s', 'document:d', 'v2', signal)).toBe('A\r\n');
    expect(apiResponse).toHaveBeenCalledWith('/api/v1/sessions/s/resource-content', {
      method: 'GET',
      query: { resourceId: 'document:d', versionRef: 'v2' },
      signal
    });
  });
  it('refuses an oversized stream instead of rendering a truncated page', async () => {
    vi.mocked(apiResponse).mockResolvedValue(new Response(new Uint8Array(2 * 1024 * 1024 + 1)));
    await expect(readSessionResourceText('s', 'd', 'v1')).rejects.toThrow('2 MB');
  });
  it('refuses inaccessible or invalidly encoded content', async () => {
    vi.mocked(apiResponse)
      .mockResolvedValueOnce(new Response('denied', { status: 403 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([0xff])));
    await expect(readSessionResourceText('s', 'd', 'v1')).rejects.toThrow('access denied');
    await expect(readSessionResourceText('s', 'd', 'v1')).rejects.toThrow();
  });
});
