import type { CapabilityOrigin } from '@keeco/contracts';
import { Link } from 'react-router-dom';
import { GlobalTag } from '@keeco/components/basic/GlobalTags';
import { capabilityOriginLabel } from './capabilityOrigin';

/** The host-decided origin. With `to`, it also leads to the package or framework it came through. */
export function CapabilitySourceTag({ origin, to }: { origin: CapabilityOrigin; to?: string }) {
  const tag = <GlobalTag size="small" tag={capabilityOriginLabel(origin)} />;
  return to ? (
    <Link className="capability-source-tag" to={to}>
      {tag}
    </Link>
  ) : (
    <span className="capability-source-tag">{tag}</span>
  );
}
