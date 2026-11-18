import { useState, type ReactNode } from 'react';
import {
  Cable,
  CircleCheck,
  CircleHelp,
  LoaderCircle,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal
} from 'lucide-react';
import { Button, Disclosure } from '@keeco/components/basic';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { standardPluginFailure } from '../plugins/catalog/standardFailure';
import type {
  ManagedMcpApproval,
  ManagedMcpComponent,
  ManagedPluginSnapshot
} from './StandardPluginManagement';
import { RevokeMcpApproval } from './RevokeMcpApproval';
import { MemoryLibraryTools } from './memory/MemoryLibraryTools';
import './MemoryConnectionPanel.css';

export function MemoryConnectionPanel({
  row,
  component,
  approval,
  busy,
  actionError,
  act,
  children
}: {
  row: ManagedPluginSnapshot;
  component: ManagedMcpComponent;
  approval: ManagedMcpApproval | undefined;
  busy: boolean;
  actionError?: string | undefined;
  act(action: 'enable' | 'disable' | 'recover'): Promise<void>;
  children: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const status = row.installation.observedState;
  const active = status === 'active' || status === 'partially_active';
  const granted = approval?.status === 'approved';
  const failed =
    status === 'failed' || ['activation_failed', 'release_failed'].includes(row.control.phase);
  const changing = !failed && row.control.phase !== 'idle';
  const serviceIssue = row.control.acquisitions?.find(
    (a) => a.componentId === component.id
  )?.failure;
  const issue = serviceIssue ?? row.installation.lastError;
  const notices = {
    recover: [ShieldAlert, '安装需要恢复', '恢复安装后，可以重新配置授权并启用服务。'],
    transition: [LoaderCircle, '正在更新连接', '完成后将自动更新运行状态。'],
    missing: [
      ShieldAlert,
      '此版本尚未授权',
      '暂停这个安装的客户端组件即可编辑连接，保存后可重新启用。'
    ],
    inspect: [CircleHelp, '连接需要检查', '查看运行诊断，或停用插件后检查连接参数。'],
    active: [CircleCheck, '插件已启用', '暂停客户端组件后可以修改连接授权。'],
    approved: [ShieldCheck, '授权已保存', '启用插件后将连接服务并发现可用工具。'],
    setup: [SlidersHorizontal, '配置服务授权', '核对允许的 IP 地址并选择凭据方式，然后保存。']
  } as const;
  let mode: keyof typeof notices = granted ? 'approved' : 'setup';
  if (failed) mode = 'recover';
  else if (changing) mode = 'transition';
  else if (active && !granted) mode = 'missing';
  else if (active) mode = serviceIssue ? 'inspect' : 'active';
  const [Icon, title, hint] = notices[mode];
  const showEditor = !changing && !failed && !active && (!granted || editing);
  return (
    <article className="memory-connection-panel">
      <div className="memory-endpoint">
        <span className="memory-endpoint-icon">
          <Cable size={22} aria-hidden />
        </span>
        <div>
          <small>{copy('MCP 服务地址')}</small>
          <code>{component.descriptor.config?.url ?? component.name}</code>
        </div>
        {row.revision.originalVersion && (
          <span className="memory-endpoint-version">v{row.revision.originalVersion}</span>
        )}
      </div>
      <section
        aria-label={copy('连接状态')}
        className="memory-connection-notice"
        data-tone={failed || mode === 'missing' || mode === 'inspect' ? 'warning' : 'normal'}
      >
        <Icon size={18} aria-hidden />
        <div>
          <h3>{copy(title)}</h3>
          <p>{copy(hint)}</p>
        </div>
      </section>
      {actionError && (
        <p role="alert" className="memory-connection-error">
          {actionError}
        </p>
      )}
      {showEditor && children}
      {granted && active && !!approval.tools.length && (
        <MemoryLibraryTools tools={approval.tools} />
      )}
      {issue && mode !== 'missing' && (
        <Disclosure>
          <Disclosure.Summary>{copy('运行诊断')}</Disclosure.Summary>
          <p>{standardPluginFailure(issue)}</p>
        </Disclosure>
      )}
      {granted && !showEditor && !changing && (
        <Disclosure>
          <Disclosure.Summary>{copy('管理授权')}</Disclosure.Summary>
          <RevokeMcpApproval grant={approval} name={component.name} disabled={busy} />
        </Disclosure>
      )}
      {!changing && (
        <div className="memory-connection-footer">
          {failed ? (
            <Button type="primary" disabled={busy} onClick={() => void act('recover')}>
              {copy('恢复安装')}
            </Button>
          ) : active ? (
            <Button
              type={granted ? 'default' : 'primary'}
              disabled={busy}
              onClick={() => void act('disable')}
            >
              {copy(granted ? '停用以编辑' : '停用并配置授权')}
            </Button>
          ) : granted && !editing ? (
            <>
              <Button disabled={busy} onClick={() => setEditing(true)}>
                {copy('编辑授权')}
              </Button>
              <Button type="primary" disabled={busy} onClick={() => void act('enable')}>
                {copy('启用服务')}
              </Button>
            </>
          ) : granted && editing ? (
            <Button type="text" onClick={() => setEditing(false)}>
              {copy('取消编辑')}
            </Button>
          ) : null}
        </div>
      )}
    </article>
  );
}
