import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { pluginCategoryName } from '../../../components/advanced/PluginVisual';
import './pluginContractFilter.css';

export function pluginContractKeyword(contract: string) {
  return (
    /^harness\.([a-z][a-z0-9_-]*)\.v[1-9][0-9]*$/i.exec(contract.trim())?.[1] ?? contract.trim()
  );
}

export function pluginContractSearchText(contract: string) {
  return `${contract} ${pluginCategoryName('', contract)}`;
}

export function PluginContractTag({ contract }: { contract: string }) {
  useInterfaceLanguage();
  if (!contract.trim()) return null;
  return (
    <span className="plugin-contract-tag" title={contract}>
      <span>{pluginCategoryName('', contract)}</span>
      <span>{pluginContractKeyword(contract)}</span>
    </span>
  );
}

export function PluginContractFilter({
  contracts,
  value,
  onChange
}: {
  contracts: string[];
  value: string;
  onChange: (contract: string) => void;
}) {
  useInterfaceLanguage();
  const options = [
    ...new Set([...contracts, value].map((item) => item.trim()).filter(Boolean))
  ].sort((left, right) => left.localeCompare(right));
  return (
    <div
      className="plugin-contract-filter"
      role="group"
      aria-label={interfaceCopy('按合同筛选插件')}
    >
      <span className="plugin-contract-filter__label">{interfaceCopy('合同')}</span>
      <div className="plugin-contract-filter__options tm-option-switch">
        <ControlButton htmlType="button" aria-pressed={!value} onClick={() => onChange('')}>
          {interfaceCopy('全部')}
        </ControlButton>
        {options.map((contract) => (
          <ControlButton
            key={contract}
            htmlType="button"
            title={contract}
            aria-label={`${pluginCategoryName('', contract)} ${pluginContractKeyword(contract)}`}
            aria-pressed={value === contract}
            onClick={() => onChange(value === contract ? '' : contract)}
          >
            <PluginContractTag contract={contract} />
          </ControlButton>
        ))}
      </div>
    </div>
  );
}
