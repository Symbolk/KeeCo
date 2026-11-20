/** Native TLS and interface facilities, available only inside the trusted realm. */
export interface TrustedPeerFacility {
  call(
    operation:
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
      | 'discovery-start'
      | 'discovery-stop',
    payload: string
  ): string;
}
