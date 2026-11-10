import { TextInput } from '@keeco/components/basic/TextFields';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { ArrowRight, Search, Globe, Monitor } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { interactionsApi, type InteractionResourceSummary } from '@keeco/shared/api/interactions';
import './InteractionView.css';

/** Browser and computer launchers share the authorized resource chooser. */

const KIND_LABEL: Record<InteractionResourceSummary['kind'], string> = {
  browser: '浏览器',
  computer: '计算机'
};

export function InteractionResourcesPane({
  kind,
  onOpenResource
}: {
  kind: InteractionResourceSummary['kind'];
  onOpenResource: (resource: InteractionResourceSummary) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [resources, setResources] = useState<InteractionResourceSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [url, setUrl] = useState('');
  const [apps, setApps] = useState<Array<{ appRef: string; name: string }>>([]);
  const [appSearch, setAppSearch] = useState('');
  const [launching, setLaunching] = useState(false);
  const scope = useRef(0);
  useEffect(() => {
    if (kind !== 'computer') return;
    let cancelled = false;
    void interactionsApi
      .applications()
      .then((result) => {
        if (!cancelled) setApps(result.apps);
      })
      .catch((cause) => {
        if (!cancelled) setError(String(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [kind]);
  const launch = async (appRef?: string) => {
    if (launching) return;
    const visit = scope.current;
    setLaunching(true);
    setError(null);
    try {
      const resource = await interactionsApi.launch(
        kind === 'browser'
          ? { kind, url: /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}` }
          : { kind, appRef: appRef! }
      );
      if (visit !== scope.current) return;
      onOpenResource(resource);
      void refresh();
    } catch (cause) {
      if (visit === scope.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (visit === scope.current) setLaunching(false);
    }
  };

  const refresh = useCallback(async () => {
    try {
      const visit = scope.current;
      const page = await interactionsApi.listResources(kind);
      if (visit !== scope.current) return;
      setResources(page.resources.filter((row) => row.kind === kind));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [kind]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => {
      scope.current++;
      window.clearInterval(timer);
    };
  }, [refresh]);

  return (
    <div className="sess-side-content" aria-label={interfaceCopy('交互资源列表')}>
      {kind === 'browser' ? (
        <form
          className="ix-browser-start"
          onSubmit={(event) => {
            event.preventDefault();
            void launch();
          }}
        >
          <Globe size={32} strokeWidth={1.5} aria-hidden />
          <h2>{interfaceCopy('浏览器')}</h2>
          <div className="ix-start-address">
            <TextInput
              aria-label={interfaceCopy('网址')}
              placeholder={interfaceCopy('输入网址')}
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              required
              autoFocus
              disabled={launching}
            />
            <ControlButton
              htmlType="submit"
              variant="text"
              aria-label={interfaceCopy('打开网页')}
              disabled={launching || !url.trim()}
            >
              <ArrowRight size={18} />
            </ControlButton>
          </div>
          {launching ? <p role="status">{interfaceCopy('正在打开…')}</p> : null}
        </form>
      ) : (
        <div className="ix-computer-start">
          <h2>{interfaceCopy('打开应用')}</h2>
          <label className="ix-app-search">
            <Search size={16} aria-hidden />
            <TextInput
              aria-label={interfaceCopy('搜索本机应用')}
              placeholder={interfaceCopy('搜索本机应用')}
              value={appSearch}
              onChange={(event) => setAppSearch(event.target.value)}
              autoFocus
            />
          </label>
          <div className="ix-app-list">
            {apps
              .filter((app) => app.name.toLocaleLowerCase().includes(appSearch.toLocaleLowerCase()))
              .map((app) => (
                <ControlButton
                  key={app.appRef}
                  data-app-ref={app.appRef}
                  variant="text"
                  disabled={launching}
                  onClick={() => void launch(app.appRef)}
                >
                  <Monitor size={17} aria-hidden />
                  <span>{app.name}</span>
                </ControlButton>
              ))}
          </div>
          {launching ? <p role="status">{interfaceCopy('正在打开应用…')}</p> : null}
        </div>
      )}
      {error ? (
        <p className="sess-ix-error" role="alert">
          {error}
        </p>
      ) : null}
      {resources?.length ? (
        <ul className="ix-resource-list">
          {resources.map((row) => (
            <li key={row.resourceId}>
              <ControlButton
                variant="text"
                size="small"
                data-resource-id={row.resourceId}
                onClick={() => onOpenResource(row)}
              >
                {KIND_LABEL[row.kind]}
                <span className="ix-resource-time">
                  {new Date(row.updatedAt).toLocaleString(interfaceLocale())}
                </span>
              </ControlButton>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
