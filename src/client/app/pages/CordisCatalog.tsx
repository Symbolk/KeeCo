import type { CordisInventoryEntry } from '@keeco/contracts';
import { CapabilityCatalogMark } from '@keeco/shared/icons/CapabilityCatalogMark';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  cordisRowKey,
  modulePurpose,
  packageSection,
  pluginPurposes,
  pluginSections
} from './pluginDirectory';
import { useEffect, useRef, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { PluginDetailLayout } from '@keeco/components/advanced/market/PluginDetailLayout';
import { PluginCatalogStatus } from './PluginCatalogStatus';
import {
  catalogTagLabels,
  localText,
  pluginName,
  type PluginPackage
} from './pluginLibraryPresentation';

export function CordisPackageModules({
  rows,
  href,
  rootKey
}: {
  rows: CordisInventoryEntry[];
  href(key: string): string;
  rootKey?: string;
}) {
  const language = useInterfaceLanguage();
  const list = useRef<HTMLUListElement>(null);
  const { hash, state } = useLocation();
  useEffect(() => {
    if (hash === '#runtime-modules') list.current?.focus();
  }, [hash]);
  return (
    <ul
      id="runtime-modules"
      ref={list}
      tabIndex={-1}
      aria-label={copy('运行模块')}
      className="plugin-features plugin-runtime-modules"
    >
      {rows.map((row) => (
        <li key={row.key}>
          <Link
            to={href(cordisRowKey(row))}
            state={
              rootKey
                ? { ...state, fromCordisRoot: rootKey }
                : { fromPluginDigest: row.package?.digest }
            }
          >
            {localText(row.name, language)}
          </Link>{' '}
          <PluginCatalogStatus state={'cordis-' + row.state} />
        </li>
      ))}
    </ul>
  );
}

export function CordisCatalogRecord({
  row,
  product,
  productHref,
  fromParent,
  runtimeModules,
  onBack
}: {
  row: CordisInventoryEntry;
  product?: PluginPackage | undefined;
  productHref: string;
  fromParent: boolean;
  runtimeModules?: ReactNode;
  onBack(): void;
}) {
  const language = useInterfaceLanguage();
  const tags = row.localizedTags ? catalogTagLabels(row.localizedTags, language) : [];
  return (
    <PluginDetailLayout
      name={localText(row.name, language)}
      icon={<CapabilityCatalogMark category="plugins" src={row.icon ?? product?.icon} />}
      description={localText(row.summary, language)}
      backLabel={copy(fromParent ? '返回插件详情' : '返回插件目录')}
      backInlineLabel={copy('插件')}
      onBack={onBack}
      status={<PluginCatalogStatus state={'cordis-' + row.state} />}
      factsHeading={copy('运行信息')}
      sections={
        runtimeModules
          ? [{ key: 'runtime-modules', label: copy('运行模块'), children: runtimeModules }]
          : []
      }
      facts={[
        {
          label: copy('分区'),
          value: copy(pluginSections[product ? packageSection(product) : (row.section ?? 'other')])
        },
        { label: copy('用途'), value: copy(pluginPurposes[modulePurpose(row, product)]) },
        ...(tags.length
          ? [
              {
                label: copy('标签'),
                value: tags.join(' · ')
              }
            ]
          : []),
        { label: copy('运行框架'), value: 'Cordis' },
        { label: copy('模块'), value: <code>{row.module}</code> },
        ...(row.entryId ? [{ label: copy('装载条目'), value: <code>{row.entryId}</code> }] : []),
        ...(row.parent ? [{ label: copy('父插件'), value: <code>{row.parent}</code> }] : []),
        ...(product
          ? [
              {
                label: copy('所属插件包'),
                value: <Link to={productHref}>{pluginName(product, language)}</Link>
              }
            ]
          : [])
      ]}
    />
  );
}
