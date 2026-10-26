/** Native WSS facility. Handles are process resources, never persisted entity IDs. */
export interface TrustedSocketFacility {
  call(operation: 'open' | 'send' | 'poll' | 'close' | 'dispose', payload: string): string;
}
