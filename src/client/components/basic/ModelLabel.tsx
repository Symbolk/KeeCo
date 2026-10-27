import type { ReactNode } from 'react';
import type { ModelOrigin } from '@keeco/contracts';
import { ModelOriginMark } from './ModelOriginMark';

export function ModelLabel({
  model,
  children
}: {
  model: { modelOrigin?: ModelOrigin; enterpriseProvided?: boolean };
  children: ReactNode;
}) {
  return (
    <span className="model-label">
      <ModelOriginMark origin={model.modelOrigin} enterpriseProvided={model.enterpriseProvided} />
      <span>{children}</span>
    </span>
  );
}
