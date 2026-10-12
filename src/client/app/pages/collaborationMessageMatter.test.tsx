import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MatterMessageAssignmentView } from '@keeco/shared/api';
import { CollaborationMessageMatter } from './collaborationMessageMatter';

afterEach(cleanup);

const boundMatters = [
  { matterId: 'matter-release', title: '版本发布' },
  { matterId: 'matter-website', title: '官网首页' },
  { matterId: 'matter-feedback', title: '客户反馈' }
];

const assignment = (
  matterId: string,
  source: 'explicit' | 'suggested',
  messageId = 'message-1'
): MatterMessageAssignmentView => ({
  assignmentId: `${messageId}:${matterId}:${source}`,
  collaborationId: 'collab-1',
  messageId,
  matterId,
  matterTitle: boundMatters.find((item) => item.matterId === matterId)!.title,
  matterState: 'active',
  source,
  confidence: source === 'explicit' ? 1 : 0.4,
  assignedById: 'user-1',
  createdAt: '2026-09-09T12:00:00Z'
});

describe('CollaborationMessageMatter', () => {
  it('shows explicit matter tags without interrupting the chat', () => {
    render(
      <CollaborationMessageMatter
        messageId="message-1"
        collaborationId="collab-1"
        assignments={[assignment('matter-release', 'explicit')]}
        boundMatters={boundMatters}
      />
    );
    const tag = screen.getByText('版本发布');
    expect(tag.className).toContain('is-explicit');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('keeps one message related to two matters as two independent tags', () => {
    render(
      <CollaborationMessageMatter
        messageId="message-1"
        collaborationId="collab-1"
        assignments={[
          assignment('matter-release', 'explicit'),
          assignment('matter-website', 'explicit')
        ]}
        boundMatters={boundMatters}
      />
    );
    expect(screen.getByText('版本发布')).toBeTruthy();
    expect(screen.getByText('官网首页')).toBeTruthy();
  });

  it('marks suggestions as correctable hints, not settled attribution', () => {
    render(
      <CollaborationMessageMatter
        messageId="message-1"
        collaborationId="collab-1"
        assignments={[assignment('matter-feedback', 'suggested')]}
        boundMatters={boundMatters}
      />
    );
    expect(screen.getByText('客户反馈').className).toContain('is-suggested');
  });

  it('corrects attribution through an explicit assignment carrying the exact identities', () => {
    const onAssign = vi.fn();
    render(
      <CollaborationMessageMatter
        messageId="message-1"
        collaborationId="collab-1"
        assignments={[assignment('matter-release', 'explicit')]}
        boundMatters={boundMatters}
        onAssign={onAssign}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '更正事项归属' }));
    const options = screen.getByRole('listbox', { name: '可关联的事项' });
    fireEvent.click(within(options).getByRole('option', { name: '官网首页' }));
    expect(onAssign).toHaveBeenCalledWith({
      collaborationId: 'collab-1',
      messageIds: ['message-1'],
      matterId: 'matter-website'
    });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('renders nothing when the collaboration has no bound matters', () => {
    const { container } = render(
      <CollaborationMessageMatter
        messageId="message-1"
        collaborationId="collab-1"
        assignments={[]}
        boundMatters={[]}
        onAssign={vi.fn()}
      />
    );
    expect(container.textContent).toBe('');
  });

  it('ignores assignments of other messages', () => {
    render(
      <CollaborationMessageMatter
        messageId="message-2"
        collaborationId="collab-1"
        assignments={[assignment('matter-release', 'explicit', 'message-1')]}
        boundMatters={boundMatters}
      />
    );
    expect(screen.queryByText('版本发布')).toBeNull();
  });
});
