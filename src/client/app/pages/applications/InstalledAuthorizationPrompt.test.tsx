import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { applicationInstallationDetailFixture as detail } from '@keeco/shared/test/application-fixtures';
import { InstalledAuthorizationPrompt } from './InstalledAuthorizationPrompt';
afterEach(cleanup);
it('does not invent an authorization step for instruction-only skills', async () => {
  const selected = structuredClone(detail);
  selected.version.definition.components = [
    { key: 'skill', driver: 'skill', entry: 'skills/research/SKILL.md' }
  ];
  const close = vi.fn();
  render(<InstalledAuthorizationPrompt detail={selected} onClose={close} />);
  expect(screen.queryByRole('button', { name: '去授权' })).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: '完成' }));
  expect(close).toHaveBeenCalledWith(false);
});
