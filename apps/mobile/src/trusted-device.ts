/** Native I/O behind the trusted owner only. Job numbers are ephemeral handles, not entity IDs. */
export interface TrustedDeviceFacility {
  call(
    operation:
      | 'inspect-image'
      | 'describe'
      | 'start'
      | 'poll'
      | 'read'
      | 'append'
      | 'present'
      | 'release'
      | 'close',
    payload: string
  ): string;
}
