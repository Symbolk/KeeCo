import { Disclosure } from '@keeco/components/basic/Disclosure';
import type { SessionModelRoute } from '@keeco/contracts';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { modelRoutingReasonLabel } from './routingPresentation';
import './modelRoutingDecision.css';

export function ModelRoutingDecisionRow({ route }: { route: SessionModelRoute }) {
  return (
    <Disclosure className="session-model-route">
      <Disclosure.Summary>
        {interfaceCopy('{{v0}} · 自动选用', { v0: route.selectedModel })}
      </Disclosure.Summary>
      <dl>
        <dt>{interfaceCopy('默认模型')}</dt>
        <dd>{route.defaultModel}</dd>
        <dt>{interfaceCopy('选用原因')}</dt>
        <dd>{modelRoutingReasonLabel(route.reason)}</dd>
      </dl>
    </Disclosure>
  );
}
