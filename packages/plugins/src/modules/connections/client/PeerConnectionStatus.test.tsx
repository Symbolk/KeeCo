import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { PeerConnectionStatus } from './PeerPairingStatus';

afterEach(cleanup);
it('does not turn pairing, an expired request or an undelivered revocation into live connection facts', () => {
  const pair = {
    state: 'paired' as const,
    revocationPending: false,
    acknowledged: false,
    direction: 'outgoing' as const
  };
  const view = render(<PeerConnectionStatus pair={pair} />);
  expect(screen.getByText('需要确认')).toBeTruthy();
  expect(screen.queryByText('已连接')).toBeNull();
  view.rerender(<PeerConnectionStatus pair={{ ...pair, acknowledged: true }} />);
  expect(screen.getByText('已配对')).toBeTruthy();
  expect(screen.queryByText('已连接')).toBeNull();
  view.rerender(<PeerConnectionStatus pair={{ ...pair, state: 'expired' }} />);
  expect(screen.getByText('连接请求已过期')).toBeTruthy();
  expect(screen.queryByText('许可已到期')).toBeNull();
  view.rerender(
    <PeerConnectionStatus pair={{ ...pair, state: 'revoked', revocationPending: true }} />
  );
  expect(screen.getByText('撤销待送达')).toBeTruthy();
  expect(screen.getByText('本机访问已撤销，对方尚未确认收到')).toBeTruthy();
});
