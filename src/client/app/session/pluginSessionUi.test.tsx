import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { capabilityMarks } from '@keeco/shared/assets/logos/capabilities';
import type { SessionItemView } from './types';
import {
  pluginStandingLabel,
  pluginStateLabel,
  pluginStatus,
  sessionPluginRows
} from './pluginSessionModel';
import { PluginProcessRow } from './PluginProcessRow';
import { SessionStatusRow } from './SessionStatusRow';
import { ToolPluginLink } from './ToolPluginLink';
import RunTree from './RunTree';

afterEach(cleanup);

const installationId = '01a00000-0000-7000-8000-000000000001';
const product = {
  sourceNamespace: 'keeco',
  packageKey: 'knowledge',
  name: '知识订阅',
  publisher: 'KeeCo'
};

const item = (itemId: string, payload: unknown): SessionItemView => ({
  itemId,
  sessionId: 's1',
  kind: 'call',
  parentItemId: null,
  revision: 1,
  throughCursor: 'c',
  audience: 'members',
  payload
});

/** A plugin's row as the session records it once its lifecycle is written. */
const pluginItem = (state: string, extra: Record<string, unknown> = {}) =>
  item('plugin:1', {
    runId: 'r1',
    title: '载入插件 知识订阅',
    status: 'succeeded',
    lastEventType: 'plugin.applied',
    detail: JSON.stringify({ adoption: 'tool_load', pluginId: 'knowledge', installationId }),
    pluginLifecycle: {
      revision: 2,
      state,
      at: '2026-11-26T00:00:00.000Z',
      pluginId: 'knowledge',
      installationId,
      controlVersion: 2,
      packageVersion: '1.2.0',
      product,
      dependencies: [{ name: 'database', satisfied: true }],
      effects: { provided: ['knowledge'], capabilities: 3 },
      ...extra
    }
  });

/** A tool call that ran for the plugin, as its receipt names it. */
const call = (id: string, status: string, extra: Record<string, unknown> = {}) =>
  item(id, {
    runId: 'r1',
    tool: 'knowledge.query',
    status,
    receipt: { plugin: { installationId, packageKey: 'knowledge' } },
    ...extra
  });

describe('the plugin rows of a session', () => {
  it('names a plugin as its adoption fact does and reads how it stands from its tools', () => {
    const [row] = sessionPluginRows([
      pluginItem('mounted'),
      call('c1', 'succeeded'),
      call('c2', 'running')
    ]);
    expect(row).toMatchObject({
      name: '知识订阅',
      standing: 'running',
      calls: 2,
      onDemand: true,
      product,
      lifecycle: { state: 'mounted', installationId, packageVersion: '1.2.0' }
    });
    // A tool waiting for the person outranks one still running.
    const [waiting] = sessionPluginRows([
      pluginItem('mounted'),
      call('c1', 'intended', { approval: { status: 'pending' } }),
      call('c2', 'running')
    ]);
    expect(waiting!.standing).toBe('waiting');
  });

  it('follows the recorded checkpoint when no tool of the plugin is at work', () => {
    expect(sessionPluginRows([pluginItem('pending')])[0]!.standing).toBe('pending');
    expect(sessionPluginRows([pluginItem('releasing')])[0]!.standing).toBe('releasing');
    expect(sessionPluginRows([pluginItem('released')])[0]!.standing).toBe('released');
    expect(sessionPluginRows([pluginItem('failed', { phase: 'release' })])[0]).toMatchObject({
      standing: 'failed',
      phase: 'release'
    });
  });

  it('gives an older adoption fact its name and no standing', () => {
    const [row] = sessionPluginRows([
      item('plugin:old', {
        runId: 'r0',
        title: '加载资料插件',
        status: 'succeeded',
        lastEventType: 'plugin.applied'
      })
    ]);
    expect(row).toMatchObject({ name: '资料插件', calls: 0 });
    expect(row!.lifecycle).toBeUndefined();
    expect(row!.standing).toBeUndefined();
  });

  it('renders the saved logo on a plugin row before lifecycle updates arrive', () => {
    const logo = { ...product, icon: '/icons/knowledge.svg' };
    const [row] = sessionPluginRows([
      item('plugin:1', {
        runId: 'r1',
        title: '载入插件 知识订阅',
        lastEventType: 'plugin.applied',
        pluginProduct: logo
      })
    ]);
    const { container } = render(<PluginProcessRow row={row!} />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe(logo.icon);
    expect(screen.queryByText('官方')).toBeNull();
  });

  it('uses the MCP mark in the timeline and details before the first call', () => {
    const [row] = sessionPluginRows([
      pluginItem('mounted', { catalogKind: 'mcp', product: { ...product, name: '外部账单' } })
    ]);
    render(<PluginProcessRow row={row!} />);
    const trigger = screen.getByRole('button', { name: '外部账单 · 已装配' });
    expect(trigger.querySelector('img')?.getAttribute('src')).toBe(capabilityMarks.mcp);
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: '外部账单 · 已装配' });
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe(capabilityMarks.mcp);
  });

  it('reads MCP identity from historical receipts for the same run and installation', () => {
    const recall = (runId: string, id: string) =>
      call('receipt', 'succeeded', {
        runId,
        receipt: undefined,
        detail: JSON.stringify({ plugin: { installationId: id, provider: { protocol: 'mcp' } } })
      });
    const [unrelated] = sessionPluginRows([
      pluginItem('released'),
      recall('r1', 'different-installation'),
      recall('other-run', installationId)
    ]);
    const [historical] = sessionPluginRows([pluginItem('released'), recall('r1', installationId)]);
    const { rerender } = render(<PluginProcessRow row={unrelated!} />);
    const trigger = () => screen.getByRole('button', { name: '知识订阅 · 已释放' });
    expect(trigger().querySelector('img')?.getAttribute('src')).toBe(capabilityMarks.plugin);
    rerender(<PluginProcessRow row={historical!} />);
    expect(trigger().querySelector('img')?.getAttribute('src')).toBe(capabilityMarks.mcp);
  });

  it('recovers an older adoption logo from the originating input and package', () => {
    const logo = {
      ...product,
      name: 'Klein',
      sourceNamespace: 'bundled',
      packageKey: 'klein',
      icon: '/icons/saved.svg'
    };
    const input = (inputSeq: number, icon: string): SessionItemView => ({
      ...item(`input:${inputSeq}`, {
        inputSeq,
        plugins: [{ name: logo.name, version: '1.2.0', operations: [], product: { ...logo, icon } }]
      }),
      kind: 'user_message'
    });
    const adoption = (pluginId: string, kind = 'execution_binding') =>
      item('plugin:1', {
        runId: 'r1',
        sourceInputSeq: 1,
        answeringInputSeq: 2,
        title: '载入插件 Klein',
        lastEventType: 'plugin.applied',
        detail: JSON.stringify({ pluginId, adoption: kind })
      });
    const inputs = [input(1, logo.icon), input(2, '/icons/later.svg')];
    expect(sessionPluginRows([...inputs, adoption('@keeco/plugins/klein')])[0]).toMatchObject({
      product: logo
    });
    expect(sessionPluginRows([...inputs, adoption('@keeco/bundle-klein')])[0]).toMatchObject({
      product: logo
    });
    expect(
      sessionPluginRows([...inputs, adoption('different-package')])[0]?.product
    ).toBeUndefined();
    expect(
      sessionPluginRows([...inputs, adoption('@keeco/plugins/klein', 'tool_load')])[0]?.product
    ).toBeUndefined();
  });

  it('falls back to the plugin id when a row has neither a naming title nor a product', () => {
    const [row] = sessionPluginRows([pluginItem('mounted')]);
    expect(row!.name).toBe('知识订阅');
    const [unnamed] = sessionPluginRows([
      item('plugin:2', {
        runId: 'r1',
        title: '载入插件',
        lastEventType: 'plugin.lifecycle',
        pluginLifecycle: { state: 'mounted' }
      })
    ]);
    expect(unnamed!.name).toBe('插件');
  });

  it('counts only the calls of the same plugin installation', () => {
    const other = item('c9', {
      runId: 'r1',
      tool: 'calendar.query',
      status: 'succeeded',
      receipt: { plugin: { installationId: 'another-installation' } }
    });
    const [row] = sessionPluginRows([pluginItem('mounted'), call('c1', 'succeeded'), other]);
    expect(row!.calls).toBe(1);
  });

  it('keeps the same installation’s calls separate across runs', () => {
    const previous = pluginItem('released');
    const current = {
      ...previous,
      itemId: 'plugin:2',
      payload: { ...(pluginItem('mounted').payload as object), runId: 'r2' }
    };
    const rows = sessionPluginRows([
      previous,
      current,
      call('c1', 'succeeded'),
      call('c2', 'running', { runId: 'r2' })
    ]);
    expect(rows.map(({ calls, standing }) => [calls, standing])).toEqual([
      [1, 'released'],
      [1, 'running']
    ]);
  });

  it('words a failure by whether the plugin started or confirmed its release', () => {
    expect(pluginStandingLabel('failed', 'mount')).toBe('装配失败');
    expect(pluginStandingLabel('failed', 'release')).toBe('释放未确认');
    expect(pluginStandingLabel('failed')).toBe('装配失败');
    expect(pluginStandingLabel('mounted')).toBe('已装配');
    expect(pluginStateLabel('waiting')).toBe('待处理');
  });
});

describe('the plugin capsule', () => {
  const rowsOf = (...items: SessionItemView[]) => sessionPluginRows(items);
  /** A plugin known by its lifecycle alone, named after its id. */
  const lifecycleItem = (itemId: string, state: string, installation: string, pluginId: string) =>
    item(itemId, {
      runId: 'r1',
      title: `载入插件 ${pluginId}`,
      lastEventType: 'plugin.lifecycle',
      pluginLifecycle: {
        revision: 1,
        state,
        at: '2026-11-26T00:00:00.000Z',
        pluginId,
        installationId: installation,
        controlVersion: 1,
        dependencies: [],
        effects: { provided: [], capabilities: 0 }
      }
    });

  it('names the state that needs attention first and counts the plugins in it', () => {
    const running = pluginStatus(
      rowsOf(
        lifecycleItem('plugin:a', 'mounted', installationId, 'knowledge'),
        lifecycleItem('plugin:b', 'released', 'install-b', 'notes'),
        call('c1', 'running')
      )
    );
    expect(running).toMatchObject({ state: 'running', count: 1 });
    // A released plugin no longer takes a place in the capsule or its stacked marks.
    expect(running!.marks.map((row) => row.name)).toEqual(['knowledge']);
  });

  it('summarizes pending plugins and clears the capsule when all plugins are released', () => {
    const rows = rowsOf(
      lifecycleItem('plugin:a', 'pending', installationId, 'knowledge'),
      lifecycleItem('plugin:b', 'mounted', 'install-b', 'notes')
    );
    expect(pluginStatus(rows)).toMatchObject({ state: 'pending', count: 1 });
    expect(pluginStatus(rowsOf(pluginItem('released')))).toBeNull();
    expect(
      pluginStatus(
        rowsOf(
          item('plugin:old', {
            runId: 'r0',
            title: '加载资料插件',
            lastEventType: 'plugin.applied'
          })
        )
      )
    ).toBeNull();
    expect(pluginStatus(rowsOf(pluginItem('releasing'), call('late', 'running')))).toMatchObject({
      state: 'releasing',
      count: 1
    });
  });

  it('sits beside the plan as a third capsule and lists each plugin with its standing', () => {
    const rows = sessionPluginRows([pluginItem('mounted'), call('c1', 'running')]);
    render(
      <SessionStatusRow
        plan={null}
        plugins={rows}
        members={[]}
        tasks={[]}
        onOpenMember={vi.fn()}
        onOpenTasks={vi.fn()}
      />
    );
    const capsule = screen.getByRole('button', { name: '插件 · 运行中 · 1' });
    fireEvent.click(capsule);
    const dialog = screen.getByRole('dialog', { name: '插件' });
    expect(within(dialog).getByText('知识订阅')).toBeTruthy();
    expect(within(dialog).getByText('运行中')).toBeTruthy();
    const row = within(dialog).getByRole('button', { name: '知识订阅 · 运行中' });
    const stamp = within(row).getByText('Cordis');
    expect(stamp.previousElementSibling?.textContent).toBe('知识订阅');
    expect(row.getAttribute('aria-description')).toBe('由 Cordis 装配');
  });

  it('shows real checkpoints in the live capsule and retains the timeline record after release', () => {
    const at = '2026-11-26T00:00:00.000Z';
    const icon = '/icons/knowledge.svg';
    const rowAt = (states: string[]) => {
      const saved = pluginItem(states.at(-1)!, {
        revision: states.length,
        product: { ...product, icon }
      });
      return sessionPluginRows([
        {
          ...saved,
          payload: {
            ...(saved.payload as object),
            title: '载入插件 knowledge',
            pluginLifecycleHistory: states.map((state, index) => ({
              state,
              revision: index + 1,
              at
            }))
          }
        }
      ])[0]!;
    };
    const view = (row: ReturnType<typeof rowAt>) => (
      <>
        <PluginProcessRow row={row} />
        <SessionStatusRow
          plan={null}
          plugins={[row]}
          members={[]}
          tasks={[]}
          onOpenMember={vi.fn()}
          onOpenTasks={vi.fn()}
        />
      </>
    );
    const releasing = ['mounting', 'mounted', 'releasing'];
    const { rerender } = render(view(rowAt(releasing)));
    fireEvent.click(screen.getByRole('button', { name: '插件 · 释放中 · 1' }));
    const dialog = screen.getByRole('dialog', { name: '插件' });
    const livePlugin = within(dialog).getByRole('button', { name: '知识订阅 · 释放中' });
    expect(livePlugin.querySelector('img')?.getAttribute('src')).toBe(icon);
    const history = within(dialog).getByRole('list', { name: '装配过程' });
    expect([...history.querySelectorAll('li span')].map((state) => state.textContent)).toEqual([
      '装配中',
      '已装配',
      '释放中'
    ]);
    expect(history.querySelector('time')?.dateTime).toBe(at);
    expect(within(dialog).getByText('database')).toBeTruthy();

    rerender(view(rowAt([...releasing, 'released'])));
    expect(screen.queryByRole('button', { name: /^插件 ·/ })).toBeNull();
    const timelinePlugin = screen.getByRole('button', { name: '知识订阅 · 已释放' });
    expect(timelinePlugin.querySelector('img')?.getAttribute('src')).toBe(icon);
    fireEvent.click(timelinePlugin);
    const retained = screen.getByRole('dialog', { name: '知识订阅 · 已释放' });
    const storedHistory = within(retained).getByRole('list', { name: '装配过程' });
    expect(within(storedHistory).getByText('已释放')).toBeTruthy();
  });
});

describe('the plugin row and the source tag', () => {
  it('keeps the timeline tag to identity and standing and omits the version from details', () => {
    const digest = 'a'.repeat(64);
    const [row] = sessionPluginRows([pluginItem('mounted', { packageVersion: digest })]);
    render(<PluginProcessRow row={row!} />);
    const record = screen.getByRole('group', { name: '知识订阅 · 已装配' });
    const badge = within(record).getByText('已装配');
    expect(badge.getAttribute('data-standing')).toBe('mounted');
    expect(record.textContent).toBe('知识订阅已装配');
    fireEvent.click(within(record).getByRole('button'));
    const dialog = screen.getByRole('dialog', { name: '知识订阅 · 已装配' });
    expect(dialog.textContent).not.toContain(digest);
    expect(within(dialog).getByText('3 个工具')).toBeTruthy();
    expect(within(dialog).getByText('按需载入')).toBeTruthy();
    expect(within(dialog).getByText('官方')).toBeTruthy();
  });

  it('shows an older adoption fact as a tag alone, with no standing to claim', () => {
    const [row] = sessionPluginRows([
      item('plugin:old', { runId: 'r0', title: '加载资料插件', lastEventType: 'plugin.applied' })
    ]);
    render(<PluginProcessRow row={row!} />);
    expect(screen.getByRole('group', { name: '资料插件' })).toBeTruthy();
    expect(screen.queryByText(/已装配|已释放|运行中/)).toBeNull();
    expect(document.querySelector('.sess-plugin-state')).toBeNull();
  });

  it('carries no badge dot once the plugin is released and keeps a failed release readable', () => {
    const [released] = sessionPluginRows([pluginItem('released')]);
    const { unmount } = render(<PluginProcessRow row={released!} />);
    const badge = screen.getByText('已释放');
    expect(badge.getAttribute('data-standing')).toBe('released');
    expect(badge.querySelector('.sess-plugin-state-dot')).toBeNull();
    unmount();
    const [failed] = sessionPluginRows([
      pluginItem('failed', { phase: 'release', error: 'cleanup refused' })
    ]);
    render(<PluginProcessRow row={failed!} />);
    expect(screen.getByText('释放未确认').getAttribute('data-standing')).toBe('failed');
  });

  it('names the plugin that ran a call as a tag with the mark the session recorded', () => {
    render(
      <RunTree
        item={call('c1', 'succeeded', { toolDisplay: { provider: '知识订阅', operation: '查询' } })}
        descendants={[pluginItem('mounted')]}
      />
    );
    const tag = document.querySelector('.sess-plugin-source');
    expect(tag!.textContent).toContain('知识订阅');
    expect(tag!.querySelector('.plugin-identity-icon')).toBeTruthy();
    cleanup();
    render(
      <RunTree
        item={call('c1', 'succeeded', { toolDisplay: { provider: '知识订阅', operation: '查询' } })}
        descendants={[]}
      />
    );
    // Without a recorded product the tag falls back to the shared plugin mark.
    expect(
      document.querySelector('.sess-plugin-source')!.querySelector('.plugin-identity-icon')
    ).toBeNull();
    expect(document.querySelector('.sess-plugin-source')!.querySelector('img')).toBeTruthy();
  });

  it('renders the source tag as plain text when no router can take its name anywhere', () => {
    render(<ToolPluginLink name="知识订阅" identity="knowledge.query" />);
    const tag = document.querySelector('.sess-plugin-source');
    expect(tag!.textContent).toBe('知识订阅');
    expect(tag!.closest('a')).toBeNull();
  });
});
