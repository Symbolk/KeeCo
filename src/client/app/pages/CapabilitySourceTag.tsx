import { Link } from 'react-router-dom';
import { GlobalTag } from '@keeco/components/basic/GlobalTags';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';

export function CapabilitySourceTag({ source, to }: { source: string; to: string }) {
  return (
    <Link className="capability-source-tag" to={to}>
      <GlobalTag size="small" tag={copy('来源 {{source}}', { source })} />
    </Link>
  );
}
