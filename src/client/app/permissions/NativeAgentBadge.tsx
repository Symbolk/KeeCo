import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { NativeAgentSource } from '@keeco/contracts';
import { externalAgentIcons } from '../../shared/assets/logos/coding-agents';
import { nativeAgentNames } from './nativeAgentCatalog';
import './NativeAgentBadge.css';

export function NativeAgentBadge({
  source,
  iconOnly = false
}: {
  source: NativeAgentSource | undefined;
  iconOnly?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (!source) return null;
  return (
    <small
      className="native-agent-badge"
      aria-label={interfaceCopy('来源：{{v0}}', { v0: nativeAgentNames[source.provider] })}
      title={nativeAgentNames[source.provider]}
    >
      <img src={externalAgentIcons[source.provider]} width={14} height={14} alt="" />
      {iconOnly ? null : nativeAgentNames[source.provider]}
    </small>
  );
}
