import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { ArrowRight, Search, Globe, Monitor } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { interactionsApi, type InteractionResourceSummary } from '@keeco/shared/api/interactions';
import type { SessionTargetAnnotationMark } from './types';
import { InteractionView } from './InteractionView';
import './InteractionView.css';

/**
 * 交互资源面板（WP07 收尾 + ④-2 显式关联）：会话页里的浏览器交互入口。
 * 传入 sessionId 时为该会话的显式面——仅列出本会话 run 打开的资源（服务
 * 端在 browser.open 时写入 interaction_session_resources，属主列即读权限）；
 * 未传时回退到属主发现面（§8.3，跨会话资源仍可见）。
 */

const KIND_LABEL: Record<InteractionResourceSummary['kind'], string> = {
  browser: '浏览器',
  computer: '计算机'
};

export function InteractionResourcesPane({
  onAnnotate,
  sessionId,
  kind,
  onOpenResource
}: {
  /** 标注上抛（§12.3）：Session 页把它挂到待发列表，随 steer 进入模型。 */
  onAnnotate?: (mark: SessionTargetAnnotationMark) => void;
  /** 显式会话面（④-2）：本会话打开的资源优先；缺省为属主发现面。 */
  sessionId?: string;
  kind?: InteractionResourceSummary['kind'];
  onOpenResource?: (resource: InteractionResourceSummary) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [resources, setResources] = useState<InteractionResourceSummary[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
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
    if (!kind || launching) return;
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
      if (onOpenResource) onOpenResource(resource);
      else setSelected(resource.resourceId);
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
      const page = await interactionsApi.listResources(kind, kind ? undefined : sessionId);
      if (visit !== scope.current) return;
      setResources(kind ? page.resources.filter((row) => row.kind === kind) : page.resources);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [sessionId, kind]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => {
      scope.current++;
      window.clearInterval(timer);
    };
  }, [refresh]);

  // 选中资源不在最新列表（已关闭）时退出到列表态，不渲染死资源。
  useEffect(() => {
    if (resources && selected && !resources.some((row) => row.resourceId === selected))
      setSelected(null);
  }, [resources, selected]);

  if (selected)
    return (
      <div className="sess-side-content" aria-label={interfaceCopy('浏览器交互')}>
        <InteractionView
          resourceId={selected}
          onStopped={() => {
            setSelected(null);
            void refresh();
          }}
          onAnnotate={onAnnotate}
        />
        <ControlButton
          variant="text"
          size="small"
          onClick={() => {
            setSelected(null);
            void refresh();
          }}
        >
          {interfaceCopy('返回资源列表')}
        </ControlButton>
      </div>
    );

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
            <input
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
      ) : kind === 'computer' ? (
        <div className="ix-computer-start">
          <h2>{interfaceCopy('打开应用')}</h2>
          <label className="ix-app-search">
            <Search size={16} aria-hidden />
            <input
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
      ) : (
        <p className="sess-ix-status">{interfaceCopy('运行中的页面与桌面')}</p>
      )}
      {error ? (
        <p className="sess-ix-error" role="alert">
          {error}
        </p>
      ) : null}
      {kind && (!resources || resources.length === 0) ? null : resources === null ? (
        <p className="sess-ix-empty">{interfaceCopy('正在读取交互资源…')}</p>
      ) : resources.length === 0 ? (
        <p className="sess-ix-empty">
          {interfaceCopy(
            '暂无运行中的页面或桌面。让智能体打开网页或应用后，即可在标签页中观看和接管。'
          )}
        </p>
      ) : (
        <ul className="ix-resource-list">
          {resources.map((row) => (
            <li key={row.resourceId}>
              <ControlButton
                variant="text"
                size="small"
                data-resource-id={row.resourceId}
                onClick={() => (onOpenResource ? onOpenResource(row) : setSelected(row.resourceId))}
              >
                {KIND_LABEL[row.kind]}
                <span className="ix-resource-time">
                  {new Date(row.updatedAt).toLocaleString(interfaceLocale())}
                </span>
              </ControlButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
