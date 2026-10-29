import { useEffect, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { mobileDeviceCapabilities, performMobileDeviceAction } from '../../shared/api/mobileDevice';
import type { MobileDeviceAction } from '@keeco/contracts/mobile-device';
import type { AgentInputComposerExtensionAction } from '../../components/advanced/AgentInputComposer';

export function useMobileMediaPicker(
  importAttachment: (id: string) => Promise<void>,
  disabled: boolean
) {
  const [available, setAvailable] = useState<MobileDeviceAction[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      void mobileDeviceCapabilities(controller.signal)
        .then((actions) => {
          if (!controller.signal.aborted) setAvailable(actions);
        })
        .catch(() => undefined);
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      controller.abort();
      pending.current?.abort();
      window.removeEventListener('focus', refresh);
    };
  }, []);
  const select = (action: 'media.pick' | 'file.pick') => {
    if (pending.current || disabled) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    // Capture this draft's importer before the system picker opens.
    void performMobileDeviceAction(action, {}, controller.signal)
      .then(async (result) => {
        if (result.attachmentId && !controller.signal.aborted)
          await importAttachment(result.attachmentId);
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setError(failure instanceof Error ? failure.message : '文件选择失败。');
      })
      .finally(() => {
        pending.current = null;
        if (!controller.signal.aborted) setBusy(false);
      });
  };
  const actions: AgentInputComposerExtensionAction[] = available.includes('media.pick')
    ? [
        {
          id: 'mobile-media',
          description: '',
          icon: ImagePlus,
          label: busy ? '正在添加附件…' : '照片或视频',
          disabled: disabled || busy,
          onSelect: () => select('media.pick')
        }
      ]
    : [];
  return {
    actions,
    error,
    busy,
    selectFile: available.includes('file.pick') ? () => select('file.pick') : undefined
  };
}
