import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { CollaborationHistoryLoadingBar } from './CollaborationHistoryLoadingBar';

afterEach(cleanup);

it('announces collaboration history loading for assistive technology', () => {
  render(<CollaborationHistoryLoadingBar />);
  const status = screen.getByRole('status', { name: '协作历史加载中' });
  expect(status.textContent).toContain('协作历史加载中...');
});
