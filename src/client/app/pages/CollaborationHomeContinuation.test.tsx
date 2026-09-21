import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CollaborationHomeContinuation } from './CollaborationHomeContinuation';
import { measureHomeContinuationCapacity } from './collaborationHomeContinuationLayout';

vi.mock('./collaborationHomeContinuationLayout', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./collaborationHomeContinuationLayout')>();
  return {
    ...actual,
    measureHomeContinuationCapacity: vi.fn(() => null)
  };
});

afterEach(() => {
  cleanup();
  vi.mocked(measureHomeContinuationCapacity).mockReturnValue(null);
});

function continuationItems(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `item-${index + 1}`,
    title: `协作 ${index + 1}`,
    status: 'succeeded' as const
  }));
}

it('uses the server collaboration id for a separate browser tab', () => {
  const open = vi.fn();
  render(
    <CollaborationHomeContinuation
      items={[
        {
          id: 'local-workspace',
          collaborationId: 'durable-collaboration',
          title: '继续跟进',
          status: 'running'
        }
      ]}
      onOpen={open}
      onRetry={vi.fn()}
    />
  );
  const link = screen.getByRole('link', { name: /继续跟进/ });
  expect(link.getAttribute('href')).toBe('/?cid=durable-collaboration');
  fireEvent.click(link, { ctrlKey: true });
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(link);
  expect(open).toHaveBeenCalledWith('local-workspace');
});

it('filters actual waiting work and opens the durable collaboration', () => {
  const open = vi.fn();
  render(
    <CollaborationHomeContinuation
      items={[
        { id: 'a', title: '评审材料', status: 'waiting_input' },
        { id: 'b', title: '采购比价', status: 'succeeded' },
        { id: 'c', title: '待开始的讨论', status: 'idle' }
      ]}
      onOpen={open}
      onRetry={vi.fn()}
    />
  );
  expect(screen.getByText('还没有消息')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '等我确认 1' }));
  expect(screen.queryByText('采购比价')).toBeNull();
  expect(screen.queryByText('待开始的讨论')).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: /评审材料/ }));
  expect(open).toHaveBeenCalledWith('a');
});

it('distinguishes a read failure from an empty workspace', () => {
  const retry = vi.fn();
  render(<CollaborationHomeContinuation items={[]} failed onOpen={vi.fn()} onRetry={retry} />);
  expect(screen.getByRole('alert').textContent).toContain('加载失败');
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  expect(retry).toHaveBeenCalledOnce();
});

it('shows only complete rows that fit the remaining home height', () => {
  vi.mocked(measureHomeContinuationCapacity).mockReturnValue(3);
  render(
    <CollaborationHomeContinuation
      items={continuationItems(8)}
      onOpen={vi.fn()}
      onRetry={vi.fn()}
    />
  );
  expect(screen.getAllByRole('link')).toHaveLength(3);
  expect(screen.queryByText('协作 4')).toBeNull();
});

it('keeps the home scene inside one viewport without a page scrollbar', () => {
  const css = readFileSync(resolve(__dirname, 'CollaborationExperience.css'), 'utf8');
  expect(css).toMatch(
    /\.agent-home-page\.collaboration-experience-home:not\(\.agent-home-page-experience\)\s*\{[^}]*overflow:\s*hidden/s
  );
  expect(css).toMatch(
    /\.collaboration-experience-home:not\(\.agent-home-page-experience\) \.agent-home-main\s*\{[^}]*overflow:\s*hidden/s
  );
  expect(css).toMatch(
    /\.collaboration-experience-home:not\(\.agent-home-page-experience\) \.agent-home-main-inner\s*\{[^}]*height:\s*100%/s
  );
  expect(css).toMatch(
    /\.collaboration-experience-home:not\(\.agent-home-page-experience\) \.agent-home-main-inner\s*\{[^}]*max-width:\s*calc\(var\(--agent-home-conversation-max\)\s*\+\s*2\s*\*\s*var\(--agent-home-content-gutter\)\)/s
  );
  expect(css).toMatch(
    /\.collaboration-experience-home:not\(\.agent-home-page-experience\) \.agent-home-greeting\s*\{[^}]*padding:\s*8px\s*344px\s*10px\s*var\(--app-deck-home-nav-inset,\s*0px\)/s
  );
  expect(css).toMatch(/\.collaboration-home-continuation\s*\{[^}]*flex:\s*1 1 auto/s);
  expect(css).toMatch(
    /\.app-site-shell:has\(\s*\.collaboration-experience-home:not\(\.agent-home-page-experience\),\s*\.collaboration-experience-active\s*\)\s+\.app-site-body\s*\{[^}]*overflow:\s*hidden/s
  );
});

it('keeps the conversation column on one vertical scroll viewport', () => {
  const css = readFileSync(resolve(__dirname, 'CollaborationExperience.css'), 'utf8');
  expect(css).toMatch(
    /\.collaboration-experience-active \.agent-home-task-content\s*\{[^}]*overflow-x:\s*hidden/s
  );
  expect(css).toMatch(
    /\.collaboration-experience-active \.agent-home-task-content\s*\{[^}]*overflow-y:\s*auto/s
  );
  expect(css).toMatch(/\.collaboration-transcript-content\s*\{[^}]*overflow-x:\s*clip/s);
  expect(css).toMatch(/\.collaboration-transcript-content\s*\{[^}]*overflow-y:\s*visible/s);
});

it('keeps continuation cards as filled tiles without stacked borders', () => {
  const css = readFileSync(resolve(__dirname, 'CollaborationExperience.css'), 'utf8');
  expect(css).toMatch(/\.collaboration-home-task\s*\{[^}]*border:\s*0/s);
  expect(css).toMatch(/\.collaboration-home-task-foot\s*\{[^}]*border-top:\s*0/s);
  expect(css).not.toMatch(
    /\.collaboration-home-continuation header button\s*\{[^}]*border-bottom:\s*2px solid/s
  );
});

it('moves scene shortcuts into the composer on a narrow home column', () => {
  const css = readFileSync(resolve(__dirname, 'CollaborationExperience.css'), 'utf8');
  expect(css).toMatch(
    /@container app-content \(max-width: 1080px\)[\s\S]*?\.collaboration-experience-home:not\(\.agent-home-page-experience\)\s+:is\(\.collaboration-home-scenarios-heading, \.agent-home-quick-grid\)\s*\{[^}]*display:\s*none/s
  );
  expect(css).toMatch(
    /@container app-content \(max-width: 1080px\)[\s\S]*?\.agent-input-composer-chrome-row\s*\{[^}]*flex-wrap:\s*nowrap/s
  );
  expect(css).toMatch(
    /@container app-content \(max-width: 1080px\)[\s\S]*?\.agent-home-collaboration-chrome\s*\{[^}]*justify-content:\s*flex-end/s
  );
  expect(css).toMatch(
    /@container app-content \(max-width: 1080px\)[\s\S]*?\.home-scenario-shortcuts\s*\{[^}]*display:\s*inline-flex/s
  );
  expect(css).toMatch(
    /@container app-content \(max-width: 1080px\)[\s\S]*?\.collaboration-home-continuation\s*\{[^}]*order:\s*3/s
  );
  expect(css).toMatch(
    /@container app-content \(max-width: 1080px\)[\s\S]*?:is\(\.agent-input-composer, \.agent-home-composer\)\s*\{[^}]*order:\s*5/s
  );
  expect(css).toMatch(
    /@container app-content \(max-width: 1080px\)[\s\S]*?:is\(\.agent-input-composer, \.agent-home-composer\)\s*\{[^}]*margin-top:\s*auto/s
  );
});

it('keeps scenario tiles borderless to match continuation cards', () => {
  const css = readFileSync(resolve(__dirname, 'CollaborationExperience.css'), 'utf8');
  expect(css).toMatch(
    /\.collaboration-experience-home:not\(\.agent-home-page-experience\) \.agent-home-quick-card\s*\{[^}]*border:\s*0/s
  );
  expect(css).not.toMatch(
    /\.collaboration-experience-home:not\(\.agent-home-page-experience\) \.agent-home-quick-card:hover\s*\{[^}]*border-color:/s
  );
});
