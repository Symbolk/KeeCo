import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import {
  createAgentLaunchContinuation,
  matchesAgentLaunchContinuation,
  readAgentLaunchContinuation,
  removeAgentLaunchContinuation,
  useAgentLaunchContinuation
} from './agentLaunchContinuation';

describe('agentLaunchContinuation', () => {
  it('accepts a structurally valid continuation for thirty seconds', () => {
    const continuation = createAgentLaunchContinuation('ta-claw', 'TL-Claw', 1_000);

    expect(readAgentLaunchContinuation({ agentLaunch: continuation }, 30_999)).toEqual(
      continuation
    );
  });

  it('rejects stale, future, and malformed route state', () => {
    const continuation = createAgentLaunchContinuation('ta-claw', 'TL-Claw', 1_000);

    expect(readAgentLaunchContinuation({ agentLaunch: continuation }, 31_001)).toBeUndefined();
    expect(readAgentLaunchContinuation({ agentLaunch: continuation }, 999)).toBeUndefined();
    expect(
      readAgentLaunchContinuation({ agentLaunch: { source: 'agent-center' } }, 1_000)
    ).toBeUndefined();
  });

  it('removes only the launch field and preserves unrelated route state', () => {
    expect(removeAgentLaunchContinuation({ agentLaunch: {}, panel: 'files' })).toEqual({
      panel: 'files'
    });
  });

  it('matches the canonical id or tenant agent id without authorizing an unrelated agent', () => {
    const continuation = createAgentLaunchContinuation('ta-claw', 'TL-Claw', 1_000);

    expect(
      matchesAgentLaunchContinuation(continuation, {
        id: 'definition-claw',
        tenantAgentId: 'ta-claw'
      })
    ).toBe(true);
    expect(
      matchesAgentLaunchContinuation(continuation, {
        id: 'other-agent',
        tenantAgentId: 'ta-other'
      })
    ).toBe(false);
  });

  it('captures a valid continuation once and removes it from browser history state', async () => {
    const continuation = createAgentLaunchContinuation('ta-claw', 'TL-Claw');

    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/claw',
            state: {
              agentLaunch: continuation,
              panel: 'files'
            }
          }
        ]}
      >
        <Routes>
          <Route path="/claw" element={<ContinuationConsumer />} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByTestId('continuation-name').textContent).toBe('TL-Claw');
    await waitFor(() =>
      expect(screen.getByTestId('location-state').textContent).toBe('{"panel":"files"}')
    );
    expect(screen.getByTestId('continuation-name').textContent).toBe('TL-Claw');
  });
});

function ContinuationConsumer() {
  const continuation = useAgentLaunchContinuation();
  const location = useLocation();

  return (
    <>
      <output data-testid="continuation-name">{continuation?.agentName ?? ''}</output>
      <output data-testid="location-state">{JSON.stringify(location.state)}</output>
    </>
  );
}
