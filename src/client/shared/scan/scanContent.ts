import { readConnectionCode, type ConnectionCode } from '@keeco/contracts';

/** System dispatch only. Each destination retains its own preview and authorization. */
export type ScanAction = { kind: 'connection'; connection: ConnectionCode };

export function resolveScanContent(value: string): ScanAction {
  try {
    return { kind: 'connection', connection: readConnectionCode(value) };
  } catch {
    throw new Error('暂不支持此二维码');
  }
}
