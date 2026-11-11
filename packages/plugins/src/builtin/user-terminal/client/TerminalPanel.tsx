import { useTranslation } from 'react-i18next';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { useEffect, useRef, useState } from 'react';
import { Button, Input } from '@keeco/components/basic';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import type { UserTerminalInfo } from '@keeco/contracts';
import type {
  AppearanceFontSizeLevel,
  ResolvedThemeMode,
  ThemeSelectionId
} from '@keeco/shared/theme';
import { readTerminal, terminalCommand } from './terminalApi';
import { resolveAppearanceFontSizePx } from '@keeco/shared/appearanceTypography';
import '@xterm/xterm/css/xterm.css';
import './TerminalPanel.css';

export default function TerminalPanel({
  id,
  onTitle,
  visible,
  fontSize,
  resolvedThemeMode,
  themePackageId,
  customThemeColor
}: {
  id: string;
  visible: boolean;
  fontSize: AppearanceFontSizeLevel;
  resolvedThemeMode: ResolvedThemeMode;
  themePackageId: ThemeSelectionId;
  customThemeColor: string;
  onTitle: (title: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const screen = useRef<Terminal | undefined>(undefined);
  const fit = useRef<FitAddon | undefined>(undefined);
  const lease = useRef<string | null>(null);
  const sequence = useRef<number | undefined>(undefined);
  const infoRef = useRef<UserTerminalInfo | undefined>(undefined);
  useTranslation();
  const [info, setInfo] = useState<UserTerminalInfo>();
  const [writable, setWritable] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState('');
  const onTitleRef = useRef(onTitle);
  onTitleRef.current = onTitle;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const control = useRef(false);
  const sending = useRef(Promise.resolve());
  const releasing = useRef<Promise<unknown>>(Promise.resolve());
  const fail = (e: unknown) => {
    control.current = false;
    if (screen.current) screen.current.options.disableStdin = true;
    setWritable(false);
    setError(e instanceof Error ? e.message : interfaceCopy('终端连接中断。'));
  };
  const resize = async () => {
    const term = screen.current,
      addon = fit.current,
      node = root.current;
    if (
      !visibleRef.current ||
      !control.current ||
      !lease.current ||
      !term ||
      !addon ||
      !node?.clientWidth ||
      !node.clientHeight
    )
      return;
    const size = addon.proposeDimensions();
    if (!size) return;
    const cols = Math.max(2, Math.min(300, size.cols)),
      rows = Math.max(1, Math.min(100, size.rows));
    if (infoRef.current?.cols === cols && infoRef.current?.rows === rows) return;
    const result = await terminalCommand(id, {
      action: 'resize',
      lease: lease.current,
      cols,
      rows
    });
    infoRef.current = result.info;
    term.resize(cols, rows);
  };
  useEffect(() => {
    const term = new Terminal({
      fontSize: 13,
      fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
      scrollback: 500,
      minimumContrastRatio: 4.5,
      allowProposedApi: false,
      disableStdin: true
    });
    const addon = new FitAddon();
    term.loadAddon(addon);
    term.open(root.current!);
    screen.current = term;
    fit.current = addon;
    sequence.current = undefined;
    // OSC clipboard and external links are not delegated to the application.
    const clipboard = term.parser.registerOscHandler(52, () => true);
    // xterm 6 reports device status via onData too. The host emulator owns these
    // replies; replaying them from delayed output/snapshots can type into the shell.
    const reports = [
      ...[
        { final: 'c' },
        { prefix: '>', final: 'c' },
        { final: 'n' },
        { prefix: '?', final: 'n' },
        { intermediates: '$', final: 'p' },
        { prefix: '?', intermediates: '$', final: 'p' },
        { final: 't' }
      ].map((id) => term.parser.registerCsiHandler(id, () => true)),
      term.parser.registerEscHandler({ final: 'Z' }, () => true),
      term.parser.registerDcsHandler({ intermediates: '$', final: 'q' }, () => true),
      ...[4, 10, 11, 12].map((id) =>
        term.parser.registerOscHandler(id, (data) => data.includes('?'))
      )
    ];
    const input = term.onData((data) => {
      if (!control.current || !lease.current || !visibleRef.current) return;
      if (new TextEncoder().encode(data).length > 16384) {
        setError(interfaceCopy('粘贴内容过长，未发送。'));
        return;
      }
      const captured = lease.current;
      sending.current = sending.current
        .then(async () => {
          if (!control.current || lease.current !== captured || !visibleRef.current) return;
          await terminalCommand(id, { action: 'write', lease: captured, data });
        })
        .catch(fail);
    });
    const observer = new ResizeObserver(() => {
      void resize().catch(fail);
    });
    observer.observe(root.current!);
    return () => {
      input.dispose();
      clipboard.dispose();
      reports.forEach((report) => report.dispose());
      observer.disconnect();
      term.dispose();
      screen.current = undefined;
    };
  }, [id]);
  useEffect(() => {
    if (!screen.current) return;
    screen.current.options.fontSize = resolveAppearanceFontSizePx(fontSize);
    const style = getComputedStyle(root.current!);
    const foreground =
      style.getPropertyValue('--keeco-color-text-body').trim() ||
      (resolvedThemeMode === 'dark' ? '#e4e4e7' : '#222222');
    screen.current.options.theme = {
      background:
        style.getPropertyValue('--keeco-color-bg-container').trim() ||
        (resolvedThemeMode === 'dark' ? '#18181b' : '#ffffff'),
      foreground,
      cursor: foreground,
      selectionBackground: '#80808060'
    };
    void resize().catch(fail);
  }, [fontSize, resolvedThemeMode, themePackageId, customThemeColor]);
  useEffect(() => {
    if (!visible) return;
    let canceled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const attachedLease = lease.current;
        const frame = await readTerminal(id, sequence.current, attachedLease ?? undefined);
        if (canceled) return;
        infoRef.current = frame.info;
        setInfo(frame.info);
        onTitleRef.current(frame.info.title);
        if (lease.current === attachedLease) {
          control.current = frame.writable;
          setWritable(frame.writable);
        }
        const term = screen.current!;
        term.options.disableStdin = !control.current;
        if (term.cols !== frame.info.cols || term.rows !== frame.info.rows)
          term.resize(frame.info.cols, frame.info.rows);
        if (frame.frame) {
          if (frame.frame.type === 'snapshot') term.reset();
          await new Promise<void>((resolve) => term.write(frame.frame!.data, resolve));
        }
        sequence.current = frame.sequence;
        if (frame.info.state === 'close-failed')
          setError(interfaceCopy('结束进程尚未确认，可再次关闭标签页重试。'));
        if (!canceled) timer = setTimeout(() => void poll(), 200);
      } catch (e) {
        if (!canceled) fail(e);
      }
    };
    const attach = async () => {
      setError('');
      try {
        await releasing.current;
        if (canceled) return;
        const attached = await terminalCommand<{ lease: string | null }>(id, {
          action: 'attach',
          takeControl: false
        });
        if (canceled) {
          if (attached.lease)
            await terminalCommand(id, { action: 'detach', lease: attached.lease });
          return;
        }
        lease.current = attached.lease;
        control.current = !!attached.lease;
        setWritable(control.current);
        await resize();
        await poll();
      } catch (e) {
        if (!canceled) fail(e);
      }
    };
    void attach();
    return () => {
      canceled = true;
      clearTimeout(timer);
      control.current = false;
      setWritable(false);
      if (lease.current) {
        releasing.current = terminalCommand(id, { action: 'detach', lease: lease.current }).catch(
          () => {}
        );
        lease.current = null;
      }
    };
  }, [id, visible, retry]);
  const takeover = async () => {
    try {
      const result = await terminalCommand<{ lease: string | null }>(id, {
        action: 'attach',
        takeControl: true
      });
      lease.current = result.lease;
      control.current = !!result.lease;
      setWritable(control.current);
      setError('');
      await resize();
      screen.current?.focus();
    } catch (e) {
      fail(e);
    }
  };
  const rename = async () => {
    try {
      const result = await terminalCommand(id, { action: 'rename', title: name.trim() });
      setInfo(result.info);
      onTitleRef.current(result.info.title);
      setRenaming(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : interfaceCopy('重命名失败。'));
    }
  };
  return (
    <section className="workspace-terminal" aria-label={interfaceCopy('终端工作区')}>
      <div className="workspace-terminal-toolbar">
        <span title={info?.directory}>
          {interfaceCopy('本机 ·')} {info?.title ?? interfaceCopy('终端')} ·{' '}
          {info?.state === 'running'
            ? writable
              ? interfaceCopy('运行中')
              : interfaceCopy('只读')
            : info?.state === 'exited'
              ? interfaceCopy('已退出 ({{v0}})', { v0: info.exitCode })
              : info?.state === 'closed'
                ? interfaceCopy('已结束')
                : info?.state === 'closing'
                  ? interfaceCopy('结束中')
                  : interfaceCopy('连接中')}
        </span>
        {renaming ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void rename();
            }}
          >
            <Input
              aria-label={interfaceCopy('终端名称')}
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
            <Button type="text" htmlType="submit" disabled={!name.trim()}>
              {interfaceCopy('保存')}
            </Button>
            <Button type="text" onClick={() => setRenaming(false)}>
              {interfaceCopy('取消')}
            </Button>
          </form>
        ) : (
          <Button
            type="text"
            onClick={() => {
              setName(info?.title ?? interfaceCopy('终端'));
              setRenaming(true);
            }}
          >
            {interfaceCopy('重命名')}
          </Button>
        )}
        {!writable && info?.state === 'running' && (
          <Button type="text" onClick={() => void takeover()}>
            {interfaceCopy('接管输入')}
          </Button>
        )}
      </div>
      <small className="workspace-terminal-directory">
        {interfaceCopy('启动目录：')}
        {info?.directory ?? interfaceCopy('正在读取')}{' '}
        {interfaceCopy('· 关闭标签将结束进程，收起则继续运行')}
      </small>
      {error && (
        <p role="alert">
          {error}{' '}
          <Button type="text" onClick={() => setRetry((n) => n + 1)}>
            {interfaceCopy('重新连接')}
          </Button>
        </p>
      )}
      <div
        ref={root}
        className="workspace-terminal-screen"
        onPointerDown={() => {
          if (control.current) screen.current?.focus();
        }}
      />
    </section>
  );
}
