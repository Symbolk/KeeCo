/** A plugin as the session shows it: its tag, the badge that says how it stands, and its facts. */
import clsx from 'clsx';
import { Check, X } from 'lucide-react';
import type { SessionPluginProduct } from '@keeco/contracts';
import { CapabilityCatalogMark } from '@keeco/shared/icons/CapabilityCatalogMark';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { formatFullDateTime } from '@keeco/shared/format';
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
      {row.standing !== 'released' && <span className="sess-plugin-state-dot" aria-hidden />}
      {interfaceCopy(pluginStandingLabel(row.standing, row.phase))}
    </span>
  );
}

/** The assembly record shared by the timeline and the live plugin capsule. */
export function PluginDetails({
  row,
  showIdentity = true
}: {
  row: SessionPluginRow;
  showIdentity?: boolean;
}) {
  useInterfaceLanguage();
  const dependencies = row.lifecycle?.dependencies ?? [];
  const provided = row.lifecycle?.effects.provided ?? [];
  const capabilities = row.lifecycle?.effects.capabilities ?? 0;
  const publisher = row.lifecycle?.product?.publisher;
  const facts = [
    capabilities > 0 ? interfaceCopy('{{v0}} 个工具', { v0: capabilities }) : undefined,
    row.calls > 0 ? interfaceCopy('调用 {{v0}} 次', { v0: row.calls }) : undefined,
    row.onDemand ? interfaceCopy('按需载入') : undefined,
    publisher === 'KeeCo' ? interfaceCopy('官方') : publisher
  ].filter((fact): fact is string => !!fact);
  const history = row.checkpoints.map((checkpoint) => ({
    checkpoint,
    dateTime: formatFullDateTime(checkpoint.at)
  }));
  const date = history[0]?.dateTime.slice(0, 10);
  const sameDay = date && history.every(({ dateTime }) => dateTime.startsWith(date + ' '));
  const historyLabel = interfaceCopy('装配过程');
  return (
    <div className="sess-plugin-detail">
      {showIdentity && (
        <header className="sess-plugin-detail-identity">
          <PluginMark product={row.product} />
          <strong>{row.name}</strong>
          <PluginStateBadge row={row} />
        </header>
      )}
      {facts.length > 0 && (
        <p className="sess-plugin-facts">
          {facts.map((fact, index) => (
            <span key={index}>{fact}</span>
          ))}
        </p>
      )}
      {row.error ? <p className="sess-plugin-detail-error">{row.error}</p> : null}
      {history.length ? (
        <section className="sess-plugin-history">
          <div className="sess-plugin-history-heading">
            <h3>{historyLabel}</h3>
            {sameDay && <span>{date}</span>}
          </div>
          <ol className="sess-plugin-checkpoints" role="list" aria-label={historyLabel}>
            {history.map(({ checkpoint, dateTime }) => (
              <li key={checkpoint.revision}>
                <span>
                  {interfaceCopy(pluginStandingLabel(checkpoint.state, checkpoint.phase))}
                </span>
                <time dateTime={checkpoint.at} title={dateTime}>
                  {sameDay ? dateTime.slice(11) : dateTime}
                </time>
              </li>
            ))}
          </ol>
        </section>
      ) : (
        <p className="sess-plugin-no-checkpoints">{interfaceCopy('此运行仅记录了插件绑定。')}</p>
      )}
      {dependencies.length || provided.length ? (
        <dl className="sess-plugin-services">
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
                    <span>{service.name}</span>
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
