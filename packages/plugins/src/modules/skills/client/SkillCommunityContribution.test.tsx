import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSelfSkills } from '@keeco/plugins/skills/client/hooks/skills';
import { SkillCommunityContribution } from './SkillCommunityContribution';

vi.mock('@keeco/plugins/skills/client/hooks/skills', () => ({ useSelfSkills: vi.fn() }));
vi.mock('@keeco/shared/api/client', () => ({ apiCommand: vi.fn() }));

const skills = [
  { id: 'skill-one', status: 'active', latestRevisionId: 'revision-one', name: '周报写作' },
  { id: 'skill-two', status: 'active', latestRevisionId: 'revision-two', name: '代码检查' }
];
function mount(props: Partial<Parameters<typeof SkillCommunityContribution>[0]>) {
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SkillCommunityContribution attribution="周鹏" onClose={onClose} {...props} />
    </QueryClientProvider>
  );
  return onClose;
}
/** What the form's skill field shows. */
const chosen = () =>
  (document.querySelector('.ant-select-content')?.getAttribute('title') ?? '').trim();

beforeEach(() => {
  vi.mocked(useSelfSkills).mockReturnValue({ data: skills, isLoading: false } as never);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('opened by a page for one skill, starts on that skill and brings no button of its own', () => {
  const onClose = mount({ skillId: 'skill-two', open: true });
  expect(screen.queryByRole('button', { name: '发布到社区' })).toBeNull();
  expect(screen.getByRole('dialog').textContent).toContain('发布到社区');
  expect(chosen()).toBe('代码检查');
  fireEvent.click(document.querySelector('.ant-drawer-close') as HTMLElement);
  expect(onClose).toHaveBeenCalledOnce();
});

it('on its own, opens from its button and leaves the skill to be chosen', () => {
  mount({});
  fireEvent.click(screen.getByRole('button', { name: '发布到社区' }));
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(chosen()).toBe('');
});
