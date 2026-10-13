import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ActionSurface } from './ActionSurface';

afterEach(cleanup);

it('opens a rich action from the keyboard without hijacking descendant keys', () => {
  const onActivate = vi.fn();
  render(
    <ActionSurface aria-label="监测图表" onActivate={onActivate}>
      <span>调用量</span>
      <input aria-label="图表筛选" />
    </ActionSurface>
  );
  const surface = screen.getByRole('button', { name: '监测图表' });
  fireEvent.keyDown(surface, { key: 'Enter' });
  fireEvent.keyDown(surface, { key: ' ' });
  expect(onActivate).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  expect(onActivate).toHaveBeenCalledTimes(2);
});
