/** A plugin as the session shows it: its tag, the badge that says how it stands, and its facts. */
import clsx from 'clsx';
import { Check, X } from 'lucide-react';
import type { SessionPluginProduct } from '@keeco/contracts';
import { ProductTags } from '@keeco/components/basic';
import { CapabilityCatalogMark } from '@keeco/shared/icons/CapabilityCatalogMark';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { PluginIdentityIcon } from '../plugins/catalog/PluginIdentityIcon';
import { pluginStandingLabel, type SessionPluginRow } from './pluginSessionModel';
import '@keeco/components/advanced/SessionPluginReference.css';
import './pluginLifecycle.css';

/** The plugin's own mark, or the shared plugin mark when the run recorded none. */
export function PluginMark({ product }: { product?: SessionPluginProduct | undefined }) {
  return (
    <span className="session-plugin-reference__mini" aria-hidden>
      {product ? (
        <PluginIdentityIcon product={product} />
      ) : (
        <CapabilityCatalogMark category="plugins" size={16} />
      )}
    </span>
  );
}

/** A plugin's name on its mark, in the shared plugin reference's look. */
export function SessionPluginTag({
  name,
  product,
  className
}: {
  name: string;
  product?: SessionPluginProduct | undefined;
  className?: string | undefined;
}) {
  useInterfaceLanguage();
  return (
    <span className={clsx('session-plugin-reference', 'sess-plugin-tag', className)}>
      <PluginMark product={product} />
      <span>{name}</span>
    </span>
  );
}

/** Up to three plugin marks, as the status capsule's icon. */
export function PluginMarkStack({
  rows,
  size
}: {
  rows: readonly SessionPluginRow[];
  size?: number | undefined;
}) {
  return (
    <span className="sess-plugin-marks" aria-hidden>
      {rows.map((row) => (
        <span
          key={row.itemId}
          className="session-plugin-reference__mini"
          style={size ? { width: size, height: size } : undefined}
        >
          {row.product ? (
            <PluginIdentityIcon product={row.product} />
          ) : (
            <CapabilityCatalogMark category="plugins" size={16} />
          )}
        </span>
      ))}
    </span>
  );
}

/** How the plugin stands: a dot that breathes while it is assembled or running. */
export function PluginStateBadge({ row }: { row: Pick<SessionPluginRow, 'standing' | 'phase'> }) {
  useInterfaceLanguage();
  if (!row.standing) return null;
  return (
    <span className="sess-plugin-state" data-standing={row.standing}>
      <span className="sess-plugin-state-dot" aria-hidden />
      {interfaceCopy(pluginStandingLabel(row.standing, row.phase))}
    </span>
  );
}

/** What the row states about the plugin beyond its name. Each fact shows only when recorded. */
export function PluginFacts({ row }: { row: SessionPluginRow }) {
  useInterfaceLanguage();
  const version = row.lifecycle?.packageVersion;
  const capabilities = row.lifecycle?.effects.capabilities ?? 0;
  const publisher = row.product?.publisher;
  return (
    <>
      {version ? <span className="sess-plugin-fact">{`v${version}`}</span> : null}
      {capabilities > 0 ? (
        <span className="sess-plugin-fact">
          {interfaceCopy('{{v0}} 个工具', { v0: capabilities })}
        </span>
      ) : null}
      {row.onDemand ? <span className="sess-plugin-fact">{interfaceCopy('按需载入')}</span> : null}
      {publisher &&
        (publisher === 'KeeCo' ? (
          <ProductTags tags={['official']} />
        ) : (
          <span className="sess-plugin-fact">{publisher}</span>
        ))}
    </>
  );
}

/** The facts a hover reveals: how the plugin stands, what it depends on and what it registered. */
export function PluginDetails({ row }: { row: SessionPluginRow }) {
  useInterfaceLanguage();
  const dependencies = row.lifecycle?.dependencies ?? [];
  const provided = row.lifecycle?.effects.provided ?? [];
  return (
    <div className="sess-plugin-detail">
      <div className="sess-plugin-detail-identity">
        <PluginMark product={row.product} />
        <strong>{row.name}</strong>
        {row.lifecycle?.packageVersion ? <small>{`v${row.lifecycle.packageVersion}`}</small> : null}
      </div>
      {row.standing ? (
        <div className="sess-plugin-detail-status">
          <PluginStateBadge row={row} />
          {row.calls > 0 ? (
            <span className="sess-plugin-fact">
              {interfaceCopy('调用 {{v0}} 次', { v0: row.calls })}
            </span>
          ) : null}
        </div>
      ) : null}
      {row.error ? <p className="sess-plugin-detail-error">{row.error}</p> : null}
      {dependencies.length || provided.length ? (
        <dl className="sess-plugin-detail-dl">
          {dependencies.length ? (
            <>
              <dt>{interfaceCopy('依赖')}</dt>
              <dd>
                {dependencies.map((service) => (
                  <span
                    key={service.name}
                    className="sess-plugin-dependency"
                    data-missing={service.satisfied ? undefined : true}
                  >
                    {service.satisfied ? (
                      <Check size={12} aria-hidden />
                    ) : (
                      <X size={12} aria-hidden />
                    )}
                    {service.name}
                  </span>
                ))}
              </dd>
            </>
          ) : null}
          {provided.length ? (
            <>
              <dt>{interfaceCopy('提供')}</dt>
              <dd>{provided.join('、')}</dd>
            </>
          ) : null}
        </dl>
      ) : null}
    </div>
  );
}

/** The row's spoken name: the plugin and how it stands. */
export function pluginSpokenLabel(row: SessionPluginRow): string {
  const state = row.standing ? pluginStandingLabel(row.standing, row.phase) : undefined;
  return state ? `${row.name} · ${interfaceCopy(state)}` : row.name;
}
