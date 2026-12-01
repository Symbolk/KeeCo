import { expect, it, vi } from 'vitest';
import { composeSessionUI, type SessionUIContribution } from './session';

it('keeps contributions with the same local keys distinct and only projects current bindings', () => {
  const first = vi.fn();
  const second = vi.fn();
  const entries: SessionUIContribution[] = ['one', 'two'].map((key, i) => ({
    key,
    actions: [{ key: 'open', label: key, onExecute: i ? second : first }],
    timelineEntries: [{ key: 'record', at: '2026-10-29T00:00:00Z', node: key }],
    backgroundRunIds: ['shared-run', key],
    composer: { key: 'controls', slotDisabledReason: key },
    workspace: [{ pluginKey: key, view: 'record', render: () => key }],
    overlay: <p>{key}</p>
  }));
  const projected = composeSessionUI(entries);
  expect(new Set(projected.actions.map((action) => action.key)).size).toBe(2);
  expect(new Set(projected.timelineEntries.map((entry) => entry.key)).size).toBe(2);
  expect(new Set(projected.composer.map((entry) => entry.key)).size).toBe(2);
  expect(projected.composer.map((entry) => entry.contributionKey)).toEqual(['one', 'two']);
  projected.actions[1].onExecute();
  expect(second).toHaveBeenCalledOnce();
  expect(first).not.toHaveBeenCalled();
  expect(projected.backgroundRunIds).toEqual(['shared-run', 'one', 'two']);
  const remaining = composeSessionUI(entries.slice(0, 1));
  expect(remaining.actions).toEqual(projected.actions.slice(0, 1));
  expect(remaining.composer).toEqual(projected.composer.slice(0, 1));
  expect(remaining.workspace).toEqual(entries[0].workspace);
  expect(remaining.overlays.map((entry) => entry.key)).toEqual(['one']);
  expect(remaining.backgroundRunIds).toEqual(['shared-run', 'one']);
  expect(remaining.timelineEntries).toEqual(projected.timelineEntries.slice(0, 1));
  expect(entries[0].actions?.[0].key).toBe('open');
});

it('never selects an ambiguous owner or local action and cannot collide with built-in menu keys', () => {
  const execute = vi.fn();
  const entry: SessionUIContribution = {
    key: 'owner',
    actions: [{ key: 'archive', label: '内容', onExecute: execute }],
    backgroundRunIds: ['run'],
    overlay: <p>内容</p>
  };
  expect(composeSessionUI([entry, entry])).toEqual(composeSessionUI([]));
  expect(
    composeSessionUI([{ ...entry, actions: [...entry.actions!, ...entry.actions!] }]).actions
  ).toEqual([]);
  const action = composeSessionUI([entry]).actions[0];
  expect(action.key).not.toBe('archive');
  expect(execute).not.toHaveBeenCalled();
});

it('preserves action state and failure reasons without granting execution or manufacturing runs', () => {
  const execute = vi.fn();
  const result = composeSessionUI([
    {
      key: 'owner',
      actions: [
        {
          key: 'open',
          label: '记录',
          expanded: false,
          disabledReason: '连接已撤销',
          onExecute: execute
        }
      ]
    }
  ]);
  expect(result.actions[0]).toMatchObject({ expanded: false, disabledReason: '连接已撤销' });
  expect(result.backgroundRunIds).toEqual([]);
  expect(execute).not.toHaveBeenCalled();
});

it('removes ambiguous process definitions and restores the remaining owner after unload', () => {
  const first = { kind: 'application.assembly', present: () => ({ title: '装配' }) };
  const second = { kind: first.kind, present: () => ({ title: '其他装配' }) };
  const one = { key: 'one', processDefinitions: [first] };
  const two = { key: 'two', processDefinitions: [second] };
  expect(composeSessionUI([one, two]).processDefinitions).toEqual([]);
  expect(composeSessionUI([one]).processDefinitions).toEqual([first]);
  expect(composeSessionUI([]).processDefinitions).toEqual([]);
});
