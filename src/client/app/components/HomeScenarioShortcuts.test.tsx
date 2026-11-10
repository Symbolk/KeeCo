import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { collaborationScenarios } from '../pages/collaborationScenarios';
import { HomeScenarioShortcuts } from './HomeScenarioShortcuts';

afterEach(cleanup);

it('shows three scenario titles and opens the rest from more', async () => {
  const onSelect = vi.fn();
  render(<HomeScenarioShortcuts scenarios={collaborationScenarios} onSelect={onSelect} />);

  expect(screen.getByRole('button', { name: '科研场景' }).className).toContain('home-scenario-tag');
  expect(screen.getByRole('button', { name: '办公流程' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '会议纪要' })).toBeTruthy();
  expect(screen.queryByText('梳理文献、比较研究方法，整理证据与引用。')).toBeNull();
  expect(screen.queryByRole('button', { name: '数据分析' })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: '办公流程' }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(collaborationScenarios[1]);

  fireEvent.click(screen.getByRole('button', { name: '更多场景' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '数据分析' }));
  expect(onSelect).toHaveBeenLastCalledWith(collaborationScenarios[3]);
  expect(screen.queryByText('检查数据、计算指标，生成图表和分析结论。')).toBeNull();
});

it('does not apply a scene while disabled', () => {
  const onSelect = vi.fn();
  render(<HomeScenarioShortcuts scenarios={collaborationScenarios} onSelect={onSelect} disabled />);
  fireEvent.click(screen.getByRole('button', { name: '科研场景' }));
  fireEvent.click(screen.getByRole('button', { name: '更多场景' }));
  expect(screen.queryByRole('menu')).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
});
