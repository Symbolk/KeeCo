import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

  it('counts every standing plugin once none needs attention, and leaves once all are released', () => {
    const rows = rowsOf(
      lifecycleItem('plugin:a', 'pending', installationId, 'knowledge'),
      lifecycleItem('plugin:b', 'mounted', 'install-b', 'notes')
    );
    expect(pluginStatus(rows)).toMatchObject({ state: 'assembled', count: 2 });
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
  });
});

describe('the plugin row and the source tag', () => {
  it('shows a plugin as a tag, its standing as a badge and only the facts it recorded', () => {
    const [row] = sessionPluginRows([pluginItem('mounted')]);
    render(<PluginProcessRow row={row!} />);
    expect(screen.getByRole('group', { name: '知识订阅 · 已装配' })).toBeTruthy();
    const badge = screen.getByText('已装配');
    expect(badge.getAttribute('data-standing')).toBe('mounted');
    expect(screen.getByText('v1.2.0')).toBeTruthy();
    expect(screen.getByText('3 个工具')).toBeTruthy();
    expect(screen.getByText('按需载入')).toBeTruthy();
    expect(screen.getByText('官方')).toBeTruthy();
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
    expect(screen.getByText('已释放').getAttribute('data-standing')).toBe('released');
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
