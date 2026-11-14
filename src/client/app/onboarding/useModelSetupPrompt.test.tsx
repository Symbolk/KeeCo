import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useModelSetupPrompt } from './useModelSetupPrompt';

it('prompts only after confirmed setup need and keeps dismissal across remounts', async () => {
  const hook = renderHook(({ needsSetup }) => useModelSetupPrompt('prompt-once', needsSetup), {
    initialProps: { needsSetup: false }
  });
  expect(hook.result.current[0]).toBe(false);
  hook.rerender({ needsSetup: true });
  await waitFor(() => expect(hook.result.current[0]).toBe(true));
  expect(hook.result.current[2]).toBe(true);
  act(() => hook.result.current[1](false));
  hook.unmount();
  const next = renderHook(() => useModelSetupPrompt('prompt-once', true));
  expect(next.result.current[0]).toBe(false);
  act(() => next.result.current[1](true));
  expect(next.result.current[0]).toBe(true);
  expect(next.result.current[2]).toBe(false);
});

it('respects browser-session dismissal and separates identities', async () => {
  sessionStorage.setItem('keeco:model-setup-prompt:already-seen', 'shown');
  const hook = renderHook(({ subject }) => useModelSetupPrompt(subject, true), {
    initialProps: { subject: 'already-seen' }
  });
  expect(hook.result.current[0]).toBe(false);
  hook.rerender({ subject: 'new-owner' });
  await waitFor(() => expect(hook.result.current[0]).toBe(true));
  hook.rerender({ subject: 'already-seen' });
  expect(hook.result.current[0]).toBe(false);
  hook.rerender({ subject: 'new-owner' });
  expect(hook.result.current[0]).toBe(false);
});
