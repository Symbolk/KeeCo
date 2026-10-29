export interface SigningCommandResult {
  status: number | null;
  stdout?: string;
  stderr?: string;
}

export type SigningCommand = (command: string, args: string[]) => SigningCommandResult;

export interface MacSigningOptions {
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  run?: SigningCommand;
}

export function notarizationCredentials(
  env: Record<string, string | undefined>
): 'keychain' | 'apple-id' | 'api-key';
export function checkMacSigning(options?: MacSigningOptions): string[];
export function assertMacSigning(options?: MacSigningOptions): void;
export function verifyMacRelease(appPath: string, run?: SigningCommand): void;
