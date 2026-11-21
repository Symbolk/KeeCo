import { expect, it, vi } from 'vitest';
import { RTCIceTransport } from 'werift';
import {
  PeerWebRtc,
  allowedIceAddress,
  publicPeerSdp,
  validatePeerSdp,
  resolvePeerStun
} from '@keeco/connections';
const policy = { address: '192.168.1.2', publicOnly: true };
const sdp = (address: string, port = 40000) =>
  [
    'v=0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    `a=candidate:1 1 udp 2130706431 ${address} ${port} typ host`
  ].join('\r\n');

it.each([
  '127.0.0.1',
  '169.254.169.254',
  '168.63.129.16',
  '10.0.0.1',
  '172.16.1.1',
  '192.168.1.1',
  '100.100.100.200',
  '0.0.0.0',
  '224.0.0.1',
  '198.18.1.1',
  '::1',
  '::ffff:127.0.0.1',
  'private.local',
  '2130706433'
])('rejects %s before creating ICE transports or probing', async (address) => {
  const gather = vi.spyOn(RTCIceTransport.prototype, 'gather');
  const rtc = new PeerWebRtc(() => '127.0.0.1');
  try {
    await expect(rtc.answer(sdp(address), async () => {}, policy)).rejects.toThrow(
      'peer_ice_candidate_denied'
    );
    expect(gather).not.toHaveBeenCalled();
  } finally {
    gather.mockRestore();
    await rtc.close();
  }
});
it('limits remote candidates, media, protocols and service ports', () => {
  expect(() => validatePeerSdp(sdp('8.8.8.8', 80), policy)).toThrow('peer_ice_candidate_denied');
  expect(() => validatePeerSdp(sdp('8.8.8.8').replace('udp', 'tcp'), policy)).toThrow();
  expect(() =>
    validatePeerSdp(sdp('8.8.8.8') + '\r\nm=audio 9 UDP/TLS/RTP/SAVPF 0', policy)
  ).toThrow();
  expect(() =>
    validatePeerSdp(
      sdp('8.8.8.8') + '\r\na=candidate:1 1 udp 2130706431 8.8.8.8 40000 typ host'.repeat(16),
      policy
    )
  ).toThrow();
  expect(() => validatePeerSdp(sdp('8.8.8.8'), policy)).not.toThrow();
});
it('removes private bases from public SDP and confines legacy ICE to its approved subnet', async () => {
  const outgoing = publicPeerSdp(
    sdp('192.168.1.2') +
      '\r\na=candidate:2 1 udp 2130706431 8.8.8.8 40000 typ srflx raddr 192.168.1.2 rport 40000\r\nc=IN IP4 192.168.1.2',
    policy
  );
  expect(outgoing).not.toContain('192.168.1.2');
  validatePeerSdp(outgoing, policy);
  expect(
    allowedIceAddress('10.0.0.2', { address: '10.0.0.1', publicOnly: false, subnet: '10.0.0.0/24' })
  ).toBe(true);
  expect(
    allowedIceAddress('10.0.1.2', { address: '10.0.0.1', publicOnly: false, subnet: '10.0.0.0/24' })
  ).toBe(false);
  await expect(resolvePeerStun('stun:127.0.0.1:3478')).rejects.toThrow('peer_ice_server_invalid');
  await expect(resolvePeerStun('stun:169.254.169.254:3478')).rejects.toThrow();
  await expect(resolvePeerStun('stun:8.8.8.8:3478')).resolves.toEqual(['8.8.8.8', 3478]);
});

it('accepts relay candidates only against an explicitly configured TURN server', async () => {
  const { allowedRelayAddress, resolvePeerIceServer } = await import('@keeco/connections');
  const turn = { address: ['8.8.8.8', 3478] as const, username: 'relay', password: 'secret' };
  const withTurn = { ...policy, turn };
  const relayLine = (address: string, port = 40000) =>
    [
      'v=0',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
      `a=candidate:1 1 udp 2130706431 ${address} ${port} typ relay`
    ].join('\r\n');
  // Without TURN, a relay candidate is denied regardless of address.
  expect(() => validatePeerSdp(relayLine('8.8.8.8'), policy)).toThrow('peer_ice_candidate_denied');
  // With TURN, only the configured server's address is accepted.
  expect(() => validatePeerSdp(relayLine('8.8.8.8'), withTurn)).not.toThrow();
  expect(() => validatePeerSdp(relayLine('9.9.9.9'), withTurn)).toThrow(
    'peer_ice_candidate_denied'
  );
  expect(() => validatePeerSdp(relayLine('192.168.1.5'), withTurn)).toThrow();
  expect(allowedRelayAddress('8.8.8.8', withTurn)).toBe(true);
  expect(allowedRelayAddress('9.9.9.9', withTurn)).toBe(false);
  expect(allowedRelayAddress('8.8.8.8', policy)).toBe(false);
  // Host/srflx rules are unchanged when TURN is present.
  expect(() => validatePeerSdp(sdp('8.8.8.8'), withTurn)).not.toThrow();
  expect(() => validatePeerSdp(sdp('192.168.1.5'), withTurn)).toThrow();
  // TURN resolution requires public addresses and paired credentials.
  await expect(resolvePeerIceServer({ url: 'turn:8.8.8.8:3478' })).rejects.toThrow(
    'peer_ice_server_invalid'
  );
  await expect(
    resolvePeerIceServer({ url: 'turn:8.8.8.8:3478', username: 'relay' })
  ).rejects.toThrow('peer_ice_server_invalid');
  await expect(
    resolvePeerIceServer({ url: 'turn:8.8.8.8:3478', username: 'relay', credential: 'secret' })
  ).resolves.toEqual({ address: ['8.8.8.8', 3478], username: 'relay', password: 'secret' });
  await expect(
    resolvePeerIceServer({ url: 'turn:127.0.0.1:3478', username: 'r', credential: 's' })
  ).rejects.toThrow('peer_ice_server_invalid');
  await expect(
    resolvePeerIceServer({ url: 'stun:8.8.8.8:3478', username: 'r', credential: 's' })
  ).rejects.toThrow('peer_ice_server_invalid');
});
