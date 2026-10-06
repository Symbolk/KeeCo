import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import SessionStart from './SessionStart';
import { officeScenarios } from './officeScenarios';

it('offers six office scenarios as direct selections without a setup form', () => {
  const select = vi.fn();
  render(<SessionStart onSelect={select} />);
  const buttons = within(screen.getByRole('group', { name: '办公场景' })).getAllByRole('button');
  expect(buttons).toHaveLength(6);
  for (const scenario of officeScenarios) {
    fireEvent.click(screen.getByRole('button', { name: new RegExp(scenario.title) }));
    expect(select).toHaveBeenLastCalledWith(scenario);
  }
  expect(screen.queryByRole('form')).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByRole('radio')).toBeNull();
});

it('does not turn a shortcut into a persistent selected mode', () => {
  render(<SessionStart onSelect={vi.fn()} />);
  const button = screen.getByRole('button', { name: /文档撰写/ });
  fireEvent.click(button);
  expect(button.hasAttribute('aria-pressed')).toBe(false);
  expect(screen.queryByRole('form')).toBeNull();
});
