import { ChevronLeft, PanelLeft } from 'lucide-react';

/** Familiar navigation symbols share the same size and stroke weight. */
export function NavigationMenuIcon({
  size = 22,
  mirrored = false
}: {
  size?: number;
  mirrored?: boolean;
}) {
  const Icon = mirrored ? ChevronLeft : PanelLeft;
  return <Icon size={size} strokeWidth={1.8} aria-hidden="true" focusable="false" />;
}
