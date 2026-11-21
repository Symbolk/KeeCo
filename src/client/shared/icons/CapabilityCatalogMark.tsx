import { capabilityMarks } from '../assets/logos/capabilities';
import { ResourceIconImage } from './ResourceIconImage';

export function CapabilityCatalogMark({
  category,
  src,
  size = 32,
  className = 'capability-mark'
}: {
  category: 'plugins' | 'mcp' | 'skills';
  src?: string | undefined;
  size?: number;
  className?: string;
}) {
  const fallback = capabilityMarks[category === 'plugins' ? 'plugin' : category];
  const image = src && /^(?:https?:\/\/|\/(?!\/)|data:image\/)/i.test(src) ? src : undefined;
  return (
    <ResourceIconImage src={image} size={size} className={className}>
      <img className={className} src={fallback} width={size} height={size} alt="" />
    </ResourceIconImage>
  );
}
