export type CodeScanResult = { status: 'scanned'; value: string } | { status: 'cancelled' };
export interface NativeCodeScanner {
  scan(): Promise<CodeScanResult>;
  cancel(): void;
}

/** Native UI facility only. Scanned text never acts as authorization. */
export function nativeCodeScanner(): NativeCodeScanner | undefined {
  const scanner = (window as unknown as { __keecoCodeScanner?: NativeCodeScanner })
    .__keecoCodeScanner;
  return scanner && typeof scanner.scan === 'function' && typeof scanner.cancel === 'function'
    ? scanner
    : undefined;
}

export function scannerError(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('camera_denied'))
    return '相机权限未开启，请在系统设置中允许 KeeCo 使用相机，或粘贴二维码内容。';
  if (message.includes('scanner_busy')) return '扫一扫已打开，请先完成或取消当前扫描。';
  return '相机暂不可用，请重试或粘贴二维码内容。';
}
