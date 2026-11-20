import { useId, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import './CapabilityList.css';

/** A catalog section owns its heading, optional controls, and semantic list. */
export function CapabilityList({
  title,
  controls,
  notice,
  children
}: {
  title: string;
  controls?: ReactNode;
  notice?: ReactNode;
  children: ReactNode;
}) {
  const heading = useId();
  return (
    <section className="capability-list-section" aria-labelledby={heading}>
      <header>
        <h2 id={heading}>{title}</h2>
        {controls}
      </header>
      {notice}
      <ul className="capability-list">{children}</ul>
    </section>
  );
}

/** Keep independent controls and source links outside the native detail link. */
export function CapabilityListItem({
  name,
  icon,
  status,
  identifier,
  description,
  meta,
  source,
  actions,
  children,
  link,
  focusKey
}: {
  name: string;
  icon: ReactNode;
  status?: ReactNode;
  identifier?: string;
  description?: string;
  meta?: ReactNode;
  source?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  link?: LinkProps;
  focusKey?: string;
}) {
  const identity = (
    <>
      <span className="capability-item-icon" aria-hidden>
        {icon}
      </span>
      <span className="capability-item-copy">
        <span className="capability-item-title">
          <strong>{name}</strong>
          {status}
        </span>
        {description && <span className="capability-item-summary">{description}</span>}
        {identifier && <code>{identifier}</code>}
        {meta && <span className="capability-item-meta">{meta}</span>}
      </span>
    </>
  );
  return (
    <li className="capability-list-item">
      {link ? (
        <Link {...link} data-plugin-key={focusKey} className="capability-item-main">
          {identity}
        </Link>
      ) : (
        <div className="capability-item-main">{identity}</div>
      )}
      {actions && <div className="capability-item-actions">{actions}</div>}
      {source && <div className="capability-item-source">{source}</div>}
      {children && <div className="capability-item-content">{children}</div>}
    </li>
  );
}
