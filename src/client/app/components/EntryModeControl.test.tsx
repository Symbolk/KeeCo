import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EntryModeControl, entryModeOptions, type EntryMode } from './EntryModeControl';

afterEach(cleanup);

it('selects each entry mode through the dropdown and updates its trigger', async () => {
  function Control() {
    const [value, setValue] = useState<EntryMode>('smart');
    return <EntryModeControl value={value} onChange={setValue} />;
  }
  render(<Control />);
  expect(screen.queryByRole('radio')).toBeNull();
  for (const { label, description } of entryModeOptions) {
    fireEvent.click(screen.getByRole('button', { name: /^超级入口模式：/ }));
    expect(await screen.findByText(description)).toBeTruthy();
    fireEvent.click(await screen.findByRole('menuitem', { name: new RegExp(`^${label}`) }));
    expect(screen.getByRole('button', { name: `超级入口模式：${label}` })).toBeTruthy();
  }
});

it('keeps mode selection disabled while submission is in progress', () => {
  const onChange = vi.fn();
  render(<EntryModeControl value="smart" onChange={onChange} disabled />);
  const button = screen.getByRole('button', { name: '超级入口模式：智能模式' });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button);
  expect(screen.queryByRole('menu')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});
