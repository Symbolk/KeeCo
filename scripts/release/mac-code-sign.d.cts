import type { SignOptions } from '@electron/osx-sign';

declare function signMacCode(
  options: Omit<SignOptions, 'ignore'> & { ignore?: (path: string) => boolean }
): Promise<void>;
declare namespace signMacCode {
  function createSigningFilter(
    originalIgnore?: (path: string) => boolean
  ): (path: string) => boolean;
}
export = signMacCode;
