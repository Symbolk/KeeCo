/** Native TLS and interface facilities, available only inside the trusted realm. */
export interface TrustedPeerFacility {
  call(
    operation:
      | 'capabilities'
      | 'addresses'
      | 'certificate-create'
      | 'certificate-read'
      | 'listen'
      | 'request'
      | 'respond'
      | 'cancel'
      | 'stop'
      | 'poll'
      | 'close'
      /** Bounded mDNS browse on _keeco._tcp; candidates and termination arrive
       * as events through 'poll' ({kind:'discovery'|'discovery-end', scanId}). */
      | 'discovery-start'
      | 'discovery-stop'
      /** TLS request over a socket-facility job (relay channel). The pin is
       * verified during the handshake, before any request bytes are sent. */
      | 'request-channel'
      /** Attach an accepted relay channel to a listener for server-side TLS. */
      | 'accept-channel',
    payload: string
  ): string;
}
