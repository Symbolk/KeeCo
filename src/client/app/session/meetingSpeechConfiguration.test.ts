import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import {
  ASR_PREFERENCE_CHANGED,
  fetchAsrPreference
} from '@keeco/plugins/builtin/speech/client/api/asrStream';
import { useSpeechConfiguration } from '../../../../packages/plugins/src/builtin/meeting/client/useSpeechConfiguration';

vi.mock('@keeco/plugins/builtin/speech/client/api/asrStream', () => ({
  ASR_PREFERENCE_CHANGED: 'keeco:asr-preference-changed',
  fetchAsrPreference: vi.fn()
}));

it('refreshes after settings save, does not claim connectivity, and ignores stale account responses', async () => {
  const fetch = vi.mocked(fetchAsrPreference);
  let finishOld!: (value: { mode: 'stream'; configured: boolean }) => void;
  fetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishOld = resolve;
      })
  );
  const { result, rerender, unmount } = renderHook(
    ({ account }) => useSpeechConfiguration(account, true),
    {
      initialProps: { account: 'account-a' }
    }
  );
  fetch.mockResolvedValueOnce({ mode: 'browser' });
  rerender({ account: 'account-b' });
  await waitFor(() => expect(result.current).toBe('browser'));
  await act(async () => finishOld({ mode: 'stream', configured: true }));
  expect(result.current).toBe('browser');
  fetch.mockResolvedValueOnce({ mode: 'stream', configured: true });
  act(() => window.dispatchEvent(new Event(ASR_PREFERENCE_CHANGED)));
  await waitFor(() => expect(result.current).toBe('configured'));
  fetch.mockRejectedValueOnce(new Error('offline'));
  act(() => window.dispatchEvent(new Event('focus')));
  await waitFor(() => expect(result.current).toBe('unavailable'));
  unmount();
  const calls = fetch.mock.calls.length;
  window.dispatchEvent(new Event(ASR_PREFERENCE_CHANGED));
  expect(fetch.mock.calls).toHaveLength(calls);
});
