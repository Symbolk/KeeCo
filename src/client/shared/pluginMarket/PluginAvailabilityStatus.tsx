import { ProductStatus } from '@keeco/components/basic/ProductStatus';
import type { PluginDisplayDocument } from './display';
import { pluginAvailability } from './sessionAvailability';

export function PluginAvailabilityStatus({
  document,
  details = false
}: {
  document: PluginDisplayDocument;
  details?: boolean;
}) {
  const status = pluginAvailability(document);
  return (
    <ProductStatus
      domain="capability"
      value={status.value}
      description={details ? status.reason : undefined}
    />
  );
}
