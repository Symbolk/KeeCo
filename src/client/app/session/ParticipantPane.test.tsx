import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ParticipantPane from './ParticipantPane';

vi.mock('./SessionAccess', () => ({
  useSessionApi: () => ({
    listSessionMembers: async () => ({
      members: [{ principalType: 'human', principalId: 'self', status: 'active', role: 'owner' }]
    })
  }),
  useRemoteSession: () => false
}));

it('lets a solo owner leave a session note and hides the action for a viewer', async () => {
  const view = render(
    <ParticipantPane sessionId="solo" role="owner" policyRevision={1} allowNotes />
  );
  expect(await screen.findByRole('textbox', { name: '给会话参与方留言' })).toBeTruthy();
  view.rerender(<ParticipantPane sessionId="solo" role="viewer" policyRevision={1} allowNotes />);
  expect(screen.queryByRole('textbox', { name: '给会话参与方留言' })).toBeNull();
});
