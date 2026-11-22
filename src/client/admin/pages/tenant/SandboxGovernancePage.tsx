import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ProPageContainer } from '@keeco/components/advanced';
import { Button } from '@keeco/components/basic';
import '@keeco/components/advanced/ConsolePolicy.css';
import './SandboxGovernancePage.css';
import {
  loadSandboxGovernance,
  sandboxGovernanceHref,
  type SandboxGovernanceState
} from './sandboxGovernance';

const copy: Record<
  Exclude<SandboxGovernanceState['kind'], 'scope'>,
  { title: string; detail: string }
> = {
  unavailable: {
    title: '暂不可用',
    detail: ''
  },
  empty: {
    title: '暂无隔离环境',
    detail: '当前宿主没有返回隔离环境。'
  },
  forbidden: {
    title: '无权查看',
    detail: '当前账号不能查询隔离环境。'
  },
  failed: {
    title: '无法确认',
    detail: '当前无法确认宿主的隔离环境能力。'
  },
  unreadable: {
    title: '无法确认',
    detail: '当前宿主返回的隔离环境无法读取。'
  }
};

export function SandboxGovernancePage({
  name,
  unavailableDetail
}: {
  name: string;
  unavailableDetail: string;
}) {
  const { pathname, search } = useLocation();
  const [generation, setGeneration] = useState(0);
  const [state, setState] = useState<SandboxGovernanceState | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setState(null);
    void loadSandboxGovernance(controller.signal)
      .then((next) => {
        if (active) setState(next);
      })
      .catch((error: unknown) => {
        if (!active || controller.signal.aborted) return;
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setState({ kind: 'failed', related: [] });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [generation]);

  const home = sandboxGovernanceHref(pathname, search);
  const loading = state === null;
  const notice = state && state.kind !== 'scope' ? copy[state.kind] : null;
  const caution =
    state?.kind === 'unavailable' ||
    state?.kind === 'forbidden' ||
    state?.kind === 'failed' ||
    state?.kind === 'unreadable';

  return (
    <ProPageContainer surface="admin">
      <div className="keeco-sandbox-governance">
        <header className="keeco-policy-header">
          <h2>{name}</h2>
          <Button
            type="text"
            color="primary"
            aria-busy={loading}
            disabled={loading}
            onClick={() => setGeneration((current) => current + 1)}
          >
            刷新
          </Button>
        </header>
        <StatusNotice
          as="div"
          tone="warning"
          className={caution ? 'keeco-policy-unavailable' : 'keeco-sandbox-governance-status'}
          role="status"
          aria-busy={loading}
        >
          <h3>{loading ? '正在确认' : notice ? notice.title : '可用范围'}</h3>
          <p>
            {loading
              ? '正在确认当前宿主的隔离环境能力。'
              : state?.kind === 'unavailable'
                ? unavailableDetail
                : notice
                  ? notice.detail
                  : '当前宿主可以查询这些隔离环境。'}
          </p>
          {state?.kind === 'scope' && (
            <ul className="keeco-sandbox-governance-scope">
              {state.rows.map((row) => (
                <li key={row.id}>
                  <span>{row.id}</span>
                  {row.detail ? <span>{row.detail}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </StatusNotice>
        <Link className="keeco-sandbox-governance-action" to={home}>
          返回首页
        </Link>
        {state && state.related.length > 0 && (
          <>
            <hr className="keeco-sandbox-governance-divider" />
            <h3 className="keeco-sandbox-governance-related">相关管理</h3>
            <nav className="keeco-sandbox-governance-actions" aria-label="相关管理">
              {state.related.map((item) => (
                <Link
                  key={item.path}
                  className="keeco-sandbox-governance-action"
                  to={sandboxGovernanceHref(pathname, search, item.path)}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </>
        )}
      </div>
    </ProPageContainer>
  );
}
