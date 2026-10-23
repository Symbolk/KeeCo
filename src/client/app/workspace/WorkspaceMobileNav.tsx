import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, type Location } from 'react-router-dom';
import { Drawer } from '@keeco/components/basic';
import { ApplicationGlyph as SharedApplicationGlyph } from '@keeco/components/basic/ApplicationGlyph';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import { applicationCatalog } from '../../shared/applications/catalog';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';
import { useMobileKeyboardOpen } from '../../shared/hooks/useMobileKeyboardOpen';
import { applicationForLocation, desktopApplications } from './applications';
import { useSharedSessionLayout } from '../session/SessionLayout';
import { workspaceMobileNav } from './workspaceNavEntries';

/**
 * Phone bottom navigation (user-approved mobile navigation design, 2026-10-23):
 * 会话｜应用｜我的. It is a presentation grouping over the SAME application
 * catalog, retained surfaces and activation authority the desktop rail uses —
 * no second application authority, no second surface cache. The 应用 sheet
 * derives from `desktopApplications`; 我的 collects the existing account
 * entries and hosts the real login action for guests (the group itself never
 * claims or requires authentication). Selection reuses the host's
 * activateApplication so a retained document/detail route, its state and the
 * session draft come back exactly as on desktop. The bar yields to the soft
 * keyboard (shared visualViewport + focus evidence only) so the composer
 * stays visible.
 */

/** Applications surfaced by the 应用 sheet; 会话 and 设置 live on the other two tabs. */
const applicationSheetIds = new Set(
  desktopApplications
    .filter((application) => application.id !== 'session' && application.id !== 'settings')
    .map((application) => application.id)
);

/** Account-area entries on the 我的 tab, still the catalog's identity. */
const accountSheetIds = ['profile', 'settings', 'authorizations'] as const;

/**
 * Responsibility grouping for the 我的 sheet — a presentation of the SAME
 * account entries, never a second authority. A group renders only the ids
 * that actually exist in the catalog above, so no decorative placeholder
 * rows can appear.
 */
const accountEntryGroups = [
  { id: 'account', label: '账号', entries: ['profile'] },
  { id: 'preferences', label: '设置与授权', entries: ['settings', 'authorizations'] }
] as const;

export function useMobileNavActiveLocation(pathname: string, search = '') {
  return useMemo(() => {
    const application = applicationForLocation({ pathname, search });
    const sessions = workspaceMobileNav.sessions.matches(pathname, search);
    const account =
      !sessions &&
      (application.id === 'settings' ||
        application.scope === 'personal' ||
        application.scope === 'tenant' ||
        application.scope === 'platform' ||
        pathname === '/authorizations');
    const applications = !sessions && !account && application.id !== 'session';
    return { applicationId: application.id, sessions, applications, account };
  }, [pathname, search]);
}

export function WorkspaceMobileNav({
  surfaces,
  activateApplication
}: {
  surfaces: { id: string; location: Location }[];
  activateApplication: (id: string, fallback: string) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  const location = useLocation();
  const compact = useCompactViewport();
  const keyboardOpen = useMobileKeyboardOpen(compact);
  const { status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const history = useSharedSessionLayout();
  const [appsOpen, setAppsOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [appsQuery, setAppsQuery] = useState('');
  const appsTabRef = useRef<HTMLButtonElement>(null);
  const accountTabRef = useRef<HTMLButtonElement>(null);
  const active = useMobileNavActiveLocation(location.pathname, location.search);
  const signedIn = status === 'authenticated';
  const sessionSurface = surfaces.find((item) => item.id === 'session');

  useEffect(() => {
    setAppsOpen(false);
    setAccountOpen(false);
    setAppsQuery('');
  }, [location.pathname, location.search]);

  const sheetApplications = useMemo(() => {
    const query = appsQuery.trim().toLowerCase();
    return desktopApplications
      .filter((application) => applicationSheetIds.has(application.id))
      .filter(
        (application) =>
          !query ||
          application.name.toLowerCase().includes(query) ||
          application.description.toLowerCase().includes(query)
      );
  }, [appsQuery, interfaceLanguage]);

  const accountEntries = useMemo(
    () =>
      accountSheetIds.map((id) => {
        const entry = applicationCatalog[id];
        return {
          id,
          surfaceId: applicationForLocation({ pathname: entry.href, search: '' }).id,
          ...entry
        };
      }),
    [interfaceLanguage]
  );

  const SessionsIcon = workspaceMobileNav.sessions.Icon;
  const ApplicationsIcon = workspaceMobileNav.applications.Icon;
  const AccountIcon = workspaceMobileNav.account.Icon;
  const applicationsId = 'workspace-mobile-apps-sheet';
  const accountId = 'workspace-mobile-account-sheet';

  return (
    <>
      <nav
        className="workspace-mobile-nav"
        aria-label={interfaceCopy('主导航')}
        hidden={keyboardOpen || undefined}
      >
        <Link
          to="/"
          className="workspace-mobile-tab"
          aria-current={active.sessions ? 'page' : undefined}
          onClick={(event) => {
            // Already on the session surface: the tab reveals the existing
            // 项目与会话 panel instead of navigating again. Drafts, scroll
            // position and subscriptions are untouched by the toggle.
            if (active.sessions && history) {
              event.preventDefault();
              history.toggleHistory();
              return;
            }
            // Otherwise the SAME retained session surface comes back — route,
            // state and composer draft included — instead of a bare home href.
            // preventDefault comes FIRST: a refused draft guard must stop the
            // switch entirely, never fall through to the bare home href. An
            // absent optional guard permits the switch.
            if (sessionSurface) {
              event.preventDefault();
              if (history?.beforeNavigate?.() ?? true) activateApplication('session', '/');
            }
          }}
        >
          <SessionsIcon size={22} aria-hidden />
          <span
            className="workspace-underline-label"
            data-active={active.sessions ? 'true' : undefined}
          >
            {workspaceMobileNav.sessions.label}
          </span>
        </Link>
        <button
          ref={appsTabRef}
          type="button"
          id="workspace-mobile-tab-apps"
          className="workspace-mobile-tab"
          aria-label={workspaceMobileNav.applications.title}
          aria-haspopup="dialog"
          aria-expanded={appsOpen}
          aria-controls={applicationsId}
          aria-current={active.applications ? 'page' : undefined}
          onClick={() => {
            setAccountOpen(false);
            setAppsOpen(true);
          }}
        >
          <ApplicationsIcon size={22} aria-hidden />
          <span
            className="workspace-underline-label"
            data-active={active.applications ? 'true' : undefined}
          >
            {workspaceMobileNav.applications.label}
          </span>
        </button>
        <button
          ref={accountTabRef}
          type="button"
          id="workspace-mobile-tab-account"
          className="workspace-mobile-tab"
          aria-label={workspaceMobileNav.account.title}
          aria-haspopup="dialog"
          aria-expanded={accountOpen}
          aria-controls={accountId}
          aria-current={active.account ? 'page' : undefined}
          onClick={() => {
            setAppsOpen(false);
            setAccountOpen(true);
          }}
        >
          <AccountIcon size={22} aria-hidden />
          <span
            className="workspace-underline-label"
            data-active={active.account ? 'true' : undefined}
          >
            {workspaceMobileNav.account.label}
          </span>
        </button>
      </nav>

      <Drawer
        title={workspaceMobileNav.applications.title}
        placement="right"
        overlaySize="navigation"
        destroyOnHidden
        open={appsOpen}
        rootClassName="workspace-mobile-sheet"
        onClose={() => setAppsOpen(false)}
        afterOpenChange={(open) => {
          if (!open) appsTabRef.current?.focus();
        }}
      >
        <div id={applicationsId} className="workspace-mobile-sheet-body">
          <input
            type="search"
            className="workspace-mobile-sheet-search"
            aria-label={interfaceCopy('搜索应用')}
            placeholder={interfaceCopy('搜索应用')}
            value={appsQuery}
            onChange={(event) => setAppsQuery(event.target.value)}
          />
          <div className="workspace-mobile-sheet-list">
            {sheetApplications.map((application) => {
              const Icon = application.icon;
              return (
                <Link
                  key={application.id}
                  to={application.href}
                  className="workspace-mobile-sheet-item"
                  aria-current={active.applicationId === application.id ? 'page' : undefined}
                  onClick={(event) => {
                    // The host's activation authority owns the navigation so a
                    // retained surface (route + state + draft) comes back; the
                    // href stays for auxiliary open paths (e.g. new tab).
                    event.preventDefault();
                    setAppsOpen(false);
                    activateApplication(application.id, application.href);
                  }}
                >
                  {Icon ? (
                    <SharedApplicationGlyph icon={Icon} className="workspace-mobile-sheet-icon" />
                  ) : null}
                  <span className="workspace-mobile-sheet-copy">
                    <strong>{application.name}</strong>
                    <small>{application.description}</small>
                  </span>
                </Link>
              );
            })}
            {!sheetApplications.length ? (
              <p className="workspace-mobile-sheet-empty" role="status">
                {interfaceCopy('没有匹配的应用')}
              </p>
            ) : null}
          </div>
        </div>
      </Drawer>

      <Drawer
        title={workspaceMobileNav.account.title}
        placement="right"
        overlaySize="navigation"
        destroyOnHidden
        open={accountOpen}
        rootClassName="workspace-mobile-sheet"
        onClose={() => setAccountOpen(false)}
        afterOpenChange={(open) => {
          if (!open) accountTabRef.current?.focus();
        }}
      >
        {/* Sheet id, catalog entries and activateApplication handlers are
            unchanged for host/iOS compatibility; this slice only adds the
            group <section> presentation inside the existing sheet body. */}
        <div id={accountId} className="workspace-mobile-sheet-body">
          {accountEntryGroups.map((group) => {
            const entries = accountEntries.filter((entry) =>
              (group.entries as readonly string[]).includes(entry.id)
            );
            if (!entries.length) return null;
            return (
              <section key={group.id} className="workspace-mobile-sheet-group">
                <h2 className="workspace-mobile-sheet-group-title">{interfaceCopy(group.label)}</h2>
                <div className="workspace-mobile-sheet-list">
                  {entries.map((entry) => {
                    const Icon = entry.icon;
                    return (
                      <Link
                        key={entry.id}
                        to={entry.href}
                        className="workspace-mobile-sheet-item"
                        aria-current={active.applicationId === entry.surfaceId ? 'page' : undefined}
                        onClick={(event) => {
                          event.preventDefault();
                          setAccountOpen(false);
                          activateApplication(entry.surfaceId, entry.href);
                        }}
                      >
                        <SharedApplicationGlyph
                          icon={Icon}
                          className="workspace-mobile-sheet-icon"
                        />
                        <span className="workspace-mobile-sheet-copy">
                          <strong>{entry.name}</strong>
                          <small>{entry.description}</small>
                        </span>
                      </Link>
                    );
                  })}
                </div>
              </section>
            );
          })}
          {!signedIn ? (
            <button
              type="button"
              className="workspace-mobile-sheet-login"
              onClick={() => {
                setAccountOpen(false);
                requestLogin('manual');
              }}
            >
              {interfaceCopy('登录 KeeCo')}
            </button>
          ) : null}
        </div>
      </Drawer>
    </>
  );
}
