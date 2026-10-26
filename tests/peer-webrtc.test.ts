import { expect, it, vi } from 'vitest';
import { RTCIceTransport } from 'werift';
import { newEntityId } from '@keeco/ids';
import {
  PeerWebRtc,
  generatePeerCertificate,
  openPeerTlsListener,
  peerTlsRequest
} from '@keeco/connections';

it('carries the existing TLS request over real ordered WebRTC data channels without a public ICE server', async () => {
  const originalGather = RTCIceTransport.prototype.gather;
  let gathers=0;
  const gather = vi.spyOn(RTCIceTransport.prototype,'gather').mockImplementation(function(this: RTCIceTransport) {
    expect(this.connection.stunServer).toBeUndefined();
    expect(this.connection.turnServer).toBeUndefined();
    gathers++;
    return originalGather.call(this);
  });
  const source = new PeerWebRtc(()=> '127.0.0.1'),
    target = new PeerWebRtc(()=> '127.0.0.1');
  const a = await generatePeerCertificate(newEntityId()),
    b = await generatePeerCertificate(newEntityId());
  const listener = await openPeerTlsListener({
    device: { ...b, accountId: newEntityId(), label: 'target' },
    privateKey: b.privateKey,
    address: '127.0.0.1',
    port: 0,
    handle: async (_path, body, peer) => {
      expect(peer.fingerprint).toBe(a.fingerprint);
      return { accepted: body };
    }
  });
  try {
    const socket = await source.connect((offer) => {
      const candidates=offer.split('\r\n').filter(line=>line.startsWith('a=candidate:'));
      expect(candidates.length).toBeGreaterThan(0);
      expect(candidates.every(line=>line.split(' ')[4]==='127.0.0.1')).toBe(true);
      return target.answer(offer, async (stream) => {
        listener.accept(stream);
      });
    });
    try {
      const result = await peerTlsRequest({
        endpoint: 'https://127.0.0.1:1',
        socket,
        certificate: a.certificate,
        privateKey: a.privateKey,
        peerCertificate: b.certificate,
        path: '/v1/hello',
        body: { version: 1 }
      });
      expect(result).toEqual({ accepted: { version: 1 } });
      expect(gathers).toBe(2);
    } finally {
      socket.destroy();
    }
  } finally {
    await Promise.all([source.close(), target.close(), listener.close()]);
    gather.mockRestore();
  }
}, 20000);

it('does not enumerate other interfaces without an approved address',async()=>{const rtc=new PeerWebRtc(()=>null);try{await expect(rtc.connect(async()=> '')).rejects.toThrow('peer_webrtc_interface_unavailable');}finally{await rtc.close();}});
