import { isIPv4 } from 'node:net';
import { Duplex } from 'node:stream';
import { RTCPeerConnection, type RTCDataChannel } from 'werift';
import { PeerTrustError } from '@keeco/identity';

const protocol = 'keeco.peer.tls.v1';
/** Ordered, reliable WebRTC bytes. TLS and the original peer grants remain above this adapter. */
function dataStream(pc: RTCPeerConnection, channel: RTCDataChannel): Duplex {
  let pending: (() => void) | undefined;
  const stream = new Duplex({
    highWaterMark: 32768,
    read() {},
    write(bytes: Buffer, _encoding, done) {
      try {
        if (channel.readyState !== 'open') throw new Error('peer_webrtc_closed');
        if (bytes.length > 262144) throw new Error('peer_webrtc_frame_too_large');
        for (let at = 0; at < bytes.length; at += 16384)
          channel.send(bytes.subarray(at, at + 16384));
        if (channel.bufferedAmount > 32768) pending = () => done();
        else done();
      } catch (error) {
        done(error as Error);
      }
    },
    destroy(error, done) {
      clearTimeout(timer);
      pending?.();
      pending = undefined;
      void pc.close().finally(() => done(error));
    }
  });
  const timer = setTimeout(() => stream.destroy(), 30000);
  timer.unref();
  channel.bufferedAmountLowThreshold = 16384;
  channel.bufferedAmountLow.subscribe(() => {
    const next = pending;
    pending = undefined;
    next?.();
  });
  channel.onMessage.subscribe((data) => {
    if (
      typeof data === 'string' ||
      data.length > 65536 ||
      stream.readableLength + data.length > 262144
    ) {
      stream.destroy(new Error('peer_webrtc_frame_invalid'));
      return;
    }
    stream.push(data);
  });
  channel.onclose = () => stream.destroy();
  channel.onerror = () => stream.destroy(new Error('peer_webrtc_failed'));
  stream.on('error', () => undefined);
  return stream;
}

export class PeerWebRtc {
  constructor(private readonly localAddress: () => string | null) {}

  private readonly peers = new Set<RTCPeerConnection>();
  private closed = false;
  private create() {
    if (this.closed || this.peers.size >= 8)
      throw new PeerTrustError('peer_webrtc_unavailable', 503);
    // No implicit public STUN/TURN dependency or unapproved relay provider.
    const address=this.localAddress();
    if(!address || !isIPv4(address)) throw new PeerTrustError('peer_webrtc_interface_unavailable',503);
    // Disable automatic enumeration; werift's interface filter otherwise falls back
    // to all NICs when its normal enumeration excludes the approved address.
    const pc = new RTCPeerConnection({ iceServers: [], iceUseTcp: false, iceUseIpv6: false,
      iceUseIpv4:false,iceAdditionalHostAddresses:[address],iceInterfaceAddresses:{udp4:address} });
    this.peers.add(pc);
    const expiry = setTimeout(() => {
      void pc.close();
    }, 30000);
    expiry.unref();
    pc.connectionStateChange.subscribe((state) => {
      if (state === 'closed') {
        clearTimeout(expiry);
        this.peers.delete(pc);
      }
    });
    return pc;
  }
  private disableIceServers(pc: RTCPeerConnection) {
    // werift 0.25.2 supplies a public STUN default even for iceServers: [].
    // Its public ICE connection port must be cleared before every gathering.
    // This adapter never restarts ICE or reconfigures an established transport.
    if (!pc.iceTransports.length) throw new PeerTrustError('peer_webrtc_unavailable', 503);
    for (const transport of pc.iceTransports) {
      if (transport.gatheringState !== 'new') throw new PeerTrustError('peer_webrtc_unavailable', 503);
      delete transport.connection.stunServer;
      delete transport.connection.turnServer;
    }
  }
  async answer(sdp: string, accept: (stream: Duplex) => Promise<void>): Promise<string> {
    if (sdp.length > 24000 || !sdp.includes('m=application') || /m=(audio|video)/.test(sdp) || (sdp.match(/^a=candidate:/gm)?.length ?? 0)>16)
      throw new PeerTrustError('peer_webrtc_invalid', 400);
    const pc = this.create();
    let accepted=false;
    pc.ondatachannel = ({ channel }) => {
      if(accepted){void pc.close();return;}
      accepted=true;
      if (
        channel.label !== protocol ||
        channel.protocol !== protocol ||
        !channel.ordered ||
        channel.maxRetransmits !== null ||
        channel.maxPacketLifeTime !== null
      ) {
        void pc.close();
        return;
      }
      const attach = () => {
        void accept(dataStream(pc, channel)).catch(() => pc.close());
      };
      if (channel.readyState === 'open') attach();
      else channel.onopen = attach;
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp });
      const answer = await pc.createAnswer();
      this.disableIceServers(pc);
      await pc.setLocalDescription(answer);
      return pc.localDescription!.sdp;
    } catch (error) {
      await pc.close();
      throw error;
    }
  }
  async connect(signal: (offer: string) => Promise<string>): Promise<Duplex> {
    const pc = this.create();
    try {
      const channel = pc.createDataChannel(protocol, { ordered: true, protocol });
      // Attach immediately so an early opening cannot lose the completion event.
      const opened = new Promise<Duplex>((resolve, reject) => {
        const timer = setTimeout(() => {
          void pc.close();
          reject(new PeerTrustError('peer_webrtc_unavailable', 503));
        }, 5000);
        channel.onopen = () => {
          clearTimeout(timer);
          resolve(dataStream(pc, channel));
        };
        channel.onclose = () => {
          clearTimeout(timer);
          reject(new PeerTrustError('peer_webrtc_unavailable', 503));
        };
      });
      // Prevent a negotiation failure from leaving an unobserved timeout rejection.
      void opened.catch(() => undefined);
      const offer = await pc.createOffer();
      this.disableIceServers(pc);
      await pc.setLocalDescription(offer);
      const sdp = await signal(pc.localDescription!.sdp);
      if (sdp.length > 24000 || !sdp.includes('m=application') || /m=(audio|video)/.test(sdp) || (sdp.match(/^a=candidate:/gm)?.length ?? 0)>16)
        throw new PeerTrustError('peer_webrtc_invalid', 400);
      await pc.setRemoteDescription({ type: 'answer', sdp });
      return await opened;
    } catch (error) {
      await pc.close();
      throw error;
    }
  }
  async close() {
    this.closed = true;
    await Promise.allSettled([...this.peers].map((pc) => pc.close()));
    this.peers.clear();
  }
}
