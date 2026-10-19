/**
 * View gateway (WP06, design §12.1/§13.4) — watch admission and fan-out.
 *
 * The gateway sits between the frame SOURCE (the runner owning the browser;
 * its CDP session is never exposed past this point) and authorized viewers.
 * Watching is admission-scoped per audience (A19): a chat share never
 * implies a desktop stream — each ticket names its audience, resource,
 * account and fence, and a watch ticket grants FRAMES ONLY. Input authority
 * is the control channel's controller lease; evidence/files are separate
 * checks elsewhere. A ticket dies with its fence (any control transfer) and
 * with its expiry — the short-lived bound is deliberate (§13.4).
 */

import { newEntityId } from '@keeco/ids';

/** Frames the gateway keeps per resource (the source may produce faster). */
export interface WatchTicketRecord {
  readonly ticketRef: string;
  readonly accountId: string;
  readonly resourceId: string;
  readonly audience: 'account' | 'session_share';
  readonly fence: number;
  readonly expiresAt: number;
}

export interface FrameSubscriber {
  readonly subscriberId: string;
  readonly accountId: string;
  readonly ticketRef: string;
}

export type AdmissionRefusal =
  | 'ticket_unknown'
  | 'ticket_expired'
  | 'ticket_fence_stale'
  | 'ticket_resource_mismatch'
  | 'ticket_account_mismatch';

/**
 * Ticket bookkeeping + admission. Pure in-memory: production may back it with
 * the session store, but the admission RULES live here either way.
 */
export class ViewGateway {
  private readonly tickets = new Map<string, WatchTicketRecord>();
  private readonly subscribers = new Map<string, FrameSubscriber & { resourceId: string }>();

  /** Issue a watch ticket bound to account/resource/audience/fence/TTL. */
  issueTicket(input: {
    accountId: string;
    resourceId: string;
    audience: 'account' | 'session_share';
    fence: number;
    ttlMs: number;
    now: number;
  }): WatchTicketRecord {
    const record: WatchTicketRecord = {
      ticketRef: `view_${newEntityId()}`,
      accountId: input.accountId,
      resourceId: input.resourceId,
      audience: input.audience,
      fence: input.fence,
      expiresAt: input.now + input.ttlMs
    };
    this.tickets.set(record.ticketRef, record);
    return record;
  }

  /** A19 core: watch admission checks ONLY frame-viewing rights. */
  admit(input: {
    ticketRef: string;
    accountId: string;
    resourceId: string;
    now: number;
    currentFence: number;
  }): { admitted: true; subscriber: FrameSubscriber } | { refused: AdmissionRefusal } {
    const ticket = this.tickets.get(input.ticketRef);
    if (!ticket) return { refused: 'ticket_unknown' };
    if (ticket.expiresAt <= input.now) return { refused: 'ticket_expired' };
    if (ticket.accountId !== input.accountId) return { refused: 'ticket_account_mismatch' };
    if (ticket.resourceId !== input.resourceId) return { refused: 'ticket_resource_mismatch' };
    if (ticket.fence !== input.currentFence) return { refused: 'ticket_fence_stale' };
    const subscriber: FrameSubscriber & { resourceId: string } = {
      subscriberId: `sub_${newEntityId()}`,
      accountId: input.accountId,
      ticketRef: ticket.ticketRef,
      resourceId: input.resourceId
    };
    this.subscribers.set(subscriber.subscriberId, subscriber);
    return { admitted: true, subscriber };
  }

  /**
   * A control transfer (fence bump) revokes every ticket issued under the
   * old fence: a superseded controller (or viewer) must renegotiate.
   */
  fenceMoved(resourceId: string, newFence: number): void {
    for (const [ref, ticket] of this.tickets)
      if (ticket.resourceId === resourceId && ticket.fence !== newFence) this.tickets.delete(ref);
  }

  /** Explicit revocation (user stopped sharing, session ended). */
  revokeTicket(ticketRef: string): void {
    this.tickets.delete(ticketRef);
  }

  ticketCount(): number {
    return this.tickets.size;
  }

  subscriberCount(): number {
    return this.subscribers.size;
  }
}
