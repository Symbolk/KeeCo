import { afterEach, expect, it, vi } from 'vitest';
import { waitForMobileForeground } from './mobileDevice';
afterEach(() => vi.restoreAllMocks());
it('parks without timers while hidden and resumes only on visibility change', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const settled = vi.fn();
  const timer = vi.spyOn(window, 'setTimeout');
  const promise = waitForMobileForeground().then(settled);
  await Promise.resolve();
  expect(settled).not.toHaveBeenCalled();
  expect(timer).not.toHaveBeenCalled();
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  await promise;
  expect(settled).toHaveBeenCalledOnce();
});
it('cancels a parked operation and removes the visibility listener', async () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const remove = vi.spyOn(document, 'removeEventListener');
  const controller = new AbortController();
  const promise = waitForMobileForeground(controller.signal);
  controller.abort(new Error('cancelled'));
  await expect(promise).rejects.toThrow('cancelled');
  expect(remove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
});
