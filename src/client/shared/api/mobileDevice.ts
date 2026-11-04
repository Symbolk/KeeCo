import {
  createMobileNativeBridge,
  readNativeBridgeCarrier
} from '@keeco/contracts/mobile-native-bridge';
import {
  mobileDeviceActions,
  type MobileDeviceAction,
  type MobileDeviceResult
} from '@keeco/contracts/mobile-device';

export async function mobileDeviceCapabilities(
  signal?: AbortSignal
): Promise<MobileDeviceAction[]> {
  const carrier = readNativeBridgeCarrier(globalThis);
  if (!carrier) return [];
  const bridge = createMobileNativeBridge({ carrier });
  const { description } = await bridge.describe(signal ? { signal } : {});
  if (!description.capabilities.verified_mobile_runtime) return [];
  const result = (await bridge.request('device.describe', {}, signal ? { signal } : {})) as {
    actions?: unknown;
  };
  return Array.isArray(result?.actions)
    ? result.actions.filter(
        (name): name is MobileDeviceAction =>
          typeof name === 'string' && Object.hasOwn(mobileDeviceActions, name)
      )
    : [];
}

export async function performMobileDeviceAction(
  action: MobileDeviceAction,
  input: Record<string, unknown>,
  signal?: AbortSignal
): Promise<MobileDeviceResult> {
  signal?.throwIfAborted();
  mobileDeviceActions[action].parse(input);
  const carrier = readNativeBridgeCarrier(globalThis);
  if (!carrier) throw new Error('手机功能不可用。');
  const bridge = createMobileNativeBridge({ carrier });
  const started = (await bridge.request(
    'device.start',
    { action, input },
    signal ? { signal } : {}
  )) as { id?: string };
  if (!started?.id) throw new Error('无法打开手机功能，请返回应用后重试。');
  try {
    const deadline = Date.now() + 5 * 60 * 1000;
    while (Date.now() < deadline) {
      await waitForMobileForeground(signal);
      signal?.throwIfAborted();
      const result = (await bridge.request(
        'device.poll',
        { id: started.id },
        signal ? { signal } : {}
      )) as MobileDeviceResult;
      if (
        !result ||
        !['pending', 'cancelled', 'completed', 'opened', 'failed'].includes(result.status)
      )
        throw new Error('手机操作已失效，请重试。');
      if (result.status === 'failed') throw new Error(deviceErrorMessage(result.code));
      if (result.status !== 'pending') return result;
      await new Promise<void>((resolve) => window.setTimeout(resolve, 250));
    }
    throw new Error('操作等待超时，请重试。');
  } finally {
    await bridge.request('device.cancel', { id: started.id }).catch(() => undefined);
  }
}

export function deviceErrorMessage(code?: string): string {
  switch (code) {
    case 'permission_denied':
      return '未获得所需系统权限，请在系统设置中允许后重试。';
    case 'foreground_required':
      return '请返回 KeeCo 后重试。';
    case 'device_busy':
      return '请先完成当前手机操作。';
    case 'file_unavailable_or_too_large':
    case 'media_unavailable_or_too_large':
      return '无法读取文件，请选择不超过 16 MB 的文件。';
    case 'sms_unavailable':
      return '此设备无法发送短信。';
    case 'unsupported_os':
      return '当前系统版本不支持此操作。';
    default:
      return '手机操作未完成，请重试。';
  }
}

/** Park while the system picker or another app is foreground; no background polling. */
export function waitForMobileForeground(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (!document.hidden) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      document.removeEventListener('visibilitychange', changed);
      signal?.removeEventListener('abort', aborted);
    };
    const changed = () => {
      if (!document.hidden) {
        cleanup();
        resolve();
      }
    };
    const aborted = () => {
      cleanup();
      reject(signal?.reason ?? new Error('操作已取消'));
    };
    document.addEventListener('visibilitychange', changed);
    signal?.addEventListener('abort', aborted, { once: true });
    if (signal?.aborted) aborted();
    else changed();
  });
}
