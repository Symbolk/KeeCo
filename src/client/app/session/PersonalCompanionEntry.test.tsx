import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import PersonalCompanionEntry from './PersonalCompanionEntry';

const read = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api', () => ({ apiGet: read }));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ status: 'authenticated', user: { id: 'member', tenantId: 'tenant' } })
}));
vi.mock('@keeco/shared/auth/authChallengeContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth/authChallengeContext')>();
  return { ...actual, useAuthChallenge: () => ({ requestLogin: vi.fn() }) };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
function Destination() {
  const { pathname, search, hash } = useLocation();
  return <p>{pathname + search + hash}</p>;
}
it.each([
  [null, '/session'],
  [{ sessionId: 'original' }, '/session/original?highlightItem=input#history']
])('resolves a bookmark from the read-only owner lookup', async (companion, expected) => {
  read.mockResolvedValueOnce({ companion, handoffs: [] });
  render(
    <MemoryRouter initialEntries={['/session/companion?highlightItem=input#history']}>
      <Routes>
        <Route path="/session/companion" element={<PersonalCompanionEntry />} />
        <Route path="/session/:id?" element={<Destination />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findByText(String(expected));
  expect(read).toHaveBeenCalledExactlyOnceWith('/api/v1/personal-companion');
});
