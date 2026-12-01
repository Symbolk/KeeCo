import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import {
  PluginAccountRow,
  PluginConnectionSection
} from '@keeco/components/advanced/market/PluginAccountRow';
import { useState, type ReactNode } from 'react';
import {
  CircleCheck,
  CircleHelp,
  LoaderCircle,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal
} from 'lucide-react';
import { Button, Disclosure } from '@keeco/components/basic';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { MemoryLibraryTools } from './MemoryLibraryTools';
import './MemoryConnectionPanel.css';

export function MemoryConnectionPanel({
  status,
  phase,
  approval,
  busy,
  actionError,
  serviceIssue,
  diagnosis,
  revoke,
  act,
  config
}: {
  status: string;
  phase: string;
  approval: { status: string; tools: string[] } | undefined;
  diagnosis?: string | undefined;
  revoke: ReactNode;
  busy: boolean;
  actionError?: string | undefined;
  serviceIssue?: string | undefined;
  act(action: 'enable' | 'disable' | 'recover'): Promise<void>;
  config(readOnly: boolean): ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const active = status === 'active' || status === 'partially_active';
  const granted = approval?.status === 'approved';
  const failed = status === 'failed' || ['activation_failed', 'release_failed'].includes(phase);
  const changing = !failed && phase !== 'idle';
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
    setup: [SlidersHorizontal, '配置服务授权', '核对 MCP JSON 后保存连接配置。']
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
      <PluginConnectionSection title={copy('连接状态')}>
        <PluginAccountRow
          heading
          icon={<Icon size={18} />}
          name={copy(title)}
          status={copy(hint)}
        />
      </PluginConnectionSection>
      {actionError && (
        <StatusNotice as="p" tone="error" role="alert" className="memory-connection-error">
          {actionError}
        </StatusNotice>
      )}
      {config(!showEditor)}
      {granted && active && !!approval.tools.length && (
        <MemoryLibraryTools tools={approval.tools} />
      )}
      {diagnosis && mode !== 'missing' && (
        <Disclosure>
          <Disclosure.Summary>{copy('运行诊断')}</Disclosure.Summary>
          <p>{diagnosis}</p>
        </Disclosure>
      )}
      {granted && !showEditor && !changing && (
        <Disclosure>
          <Disclosure.Summary>{copy('管理授权')}</Disclosure.Summary>
          {revoke}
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
              <Button variant="outlined" disabled={busy} onClick={() => setEditing(true)}>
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

export { MemoryLibraryTools };
