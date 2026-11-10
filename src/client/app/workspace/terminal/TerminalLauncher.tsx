import { useTranslation } from 'react-i18next';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { useEffect, useRef, useState } from 'react';
import { App, Button, Dropdown } from '@keeco/components/basic';
import { Terminal } from 'lucide-react';
import type { TerminalTarget, UserTerminalEnvironment, UserTerminalInfo } from '@keeco/contracts';
import { apiQuery, apiCommand } from '../../../shared/api/client';
import { ApiError } from '../../../shared/api/errors';
import { createClientIdempotencyKey } from '../../../shared/api/idempotency';
import { resourceTab, type WorkspaceResourceTab } from '../workspaceResourceRegistry';
import { terminalCommand } from './terminalApi';

export function TerminalLauncher({
  target,
  onOpen
}: {
  target: TerminalTarget;
  onOpen: (tab: WorkspaceResourceTab) => boolean;
}) {
  useTranslation();
  const [environment, setEnvironment] = useState<UserTerminalEnvironment>();
  const [existing, setExisting] = useState<UserTerminalInfo[]>([]);
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ shell: string; key: string } | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let canceled = false;
    setEnvironment(undefined);
    const check = () => {
      void apiQuery<UserTerminalEnvironment>('/api/v1/user-terminals/environment', {
        query: { ...target }
      })
        .then((value) => {
          if (!canceled) setEnvironment(value.available && value.shells.length ? value : undefined);
        })
        .catch(() => {
          if (!canceled) setEnvironment(undefined);
        });
    };
    check();
    window.addEventListener('online', check);
    window.addEventListener('focus', check);
    return () => {
      canceled = true;
      window.removeEventListener('online', check);
      window.removeEventListener('focus', check);
    };
  }, [target.sessionId, target.projectId]);
  const discover = async () => {
    const value = await apiQuery<UserTerminalEnvironment>('/api/v1/user-terminals/environment', {
      query: { ...target }
    });
    if (!value.available || !value.shells.length)
      throw new Error(value.reason ?? interfaceCopy('本机未找到可用的 shell。'));
    if (mounted.current) setEnvironment(value);
    return value;
  };
  const refreshMenu = async () => {
    try {
      await discover();
      const result = await apiQuery<{ terminals: UserTerminalInfo[] }>('/api/v1/user-terminals', {
        query: { ...target }
      });
      if (mounted.current) setExisting(result.terminals);
    } catch {
      if (mounted.current) setEnvironment(undefined);
    }
  };
  const create = async (selectedShell?: string) => {
    if (busy) return;
    setBusy(true);
    let submitted = false;
    try {
      const discovered = await discover();
      const shell = selectedShell ?? pending.current?.shell ?? discovered.shells[0]!.path;
      if (!mounted.current) return;
      if (pending.current?.shell !== shell)
        pending.current = { shell, key: createClientIdempotencyKey('terminal-create') };
      submitted = true;
      const info = await apiCommand<UserTerminalInfo>('/api/v1/user-terminals', {
        ...target,
        shell,
        requestKey: pending.current.key
      });
      pending.current = undefined;
      if (!mounted.current || !onOpen(resourceTab('terminal', info.id, info.title)))
        await terminalCommand(info.id, { action: 'close' });
    } catch (e) {
      const code =
        e instanceof ApiError
          ? (e.body as { error?: { code?: string } } | undefined)?.error?.code
          : undefined;
      // Unknown outcomes retain the same key; only confirmed refusals allow a new request.
      if (
        code &&
        [
          'terminal_limit',
          'terminal_unavailable',
          'terminal_shell_unavailable',
          'terminal_closed',
          'terminal_request_conflict'
        ].includes(code)
      )
        pending.current = undefined;
      if (mounted.current) {
        if (
          !submitted ||
          [
            'terminal_unavailable',
            'terminal_shell_unavailable',
            'terminal_directory_unavailable',
            'terminal_session_denied',
            'terminal_project_archived'
          ].includes(code ?? '')
        )
          setEnvironment(undefined);
        else
          void message.error(
            e instanceof Error ? e.message : interfaceCopy('终端创建未完成，请重试。')
          );
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  if (!environment?.available) return null;
  return (
    <Dropdown
      trigger={['contextMenu']}
      onOpenChange={(open) => {
        if (open) void refreshMenu();
      }}
      menu={{
        items: [
          ...(environment?.shells.map((shell) => ({
            key: `shell:${shell.path}`,
            label: interfaceCopy('新建 {{v0}}', { v0: shell.name }),
            onClick: () => void create(shell.path)
          })) ?? []),
          ...existing.map((info) => ({
            key: `existing:${info.id}`,
            label: interfaceCopy('打开 {{v0}}{{v1}}', {
              v0: info.title,
              v1: info.state === 'exited' ? ' · 已退出' : ''
            }),
            onClick: () => {
              onOpen(resourceTab('terminal', info.id, info.title));
            }
          })),
          ...(!environment
            ? [{ key: 'loading', label: interfaceCopy('正在读取终端…'), disabled: true }]
            : [])
        ]
      }}
    >
      <Button
        type="text"
        disabled={busy}
        onClick={() => void create()}
        title={interfaceCopy('新建默认终端；右键选择 shell 或打开已有终端')}
      >
        <Terminal size={18} aria-hidden />
        <span>{busy ? interfaceCopy('正在打开终端…') : interfaceCopy('新建终端')}</span>
      </Button>
    </Dropdown>
  );
}
