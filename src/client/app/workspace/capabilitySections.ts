import { LayoutGrid, Link2, LayoutTemplate } from 'lucide-react';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

/** Desktop submenu and in-page categories share the same destinations. */
export function capabilitySections(extra: { value: string; label: string }[] = []) {
  return [
    { value: 'all', label: interfaceCopy('全部'), icon: LayoutGrid },
    { value: 'builtin-apps', label: interfaceCopy('内置应用'), icon: LayoutGrid },
    { value: 'os-apps', label: interfaceCopy('系统应用'), icon: LayoutGrid },
    { value: 'external-apps', label: interfaceCopy('外部应用'), icon: Link2 },
    ...extra.map((item) => ({ value: item.value, label: item.label, icon: LayoutTemplate }))
  ];
}
