import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import ResourceFrontmatter from './ResourceFrontmatter';

afterEach(cleanup);

it('presents YAML fields as readable metadata and keeps the original source behind an explicit action', () => {
  const source = `name: skill-creator
description: >-
  创建并测试技能，
  经确认后发布。
compatibility: 当前账号已授权工具
metadata:
  version: '1.0.0'
custom-field: kept-in-source`;
  render(<ResourceFrontmatter source={source} />);
  expect(screen.getByText('skill-creator')).toBeTruthy();
  expect(screen.getByText('v1.0.0')).toBeTruthy();
  expect(screen.getByText('创建并测试技能， 经确认后发布。')).toBeTruthy();
  expect(screen.getByText('当前账号已授权工具')).toBeTruthy();
  expect(document.querySelector('pre')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看 YAML' }));
  expect(document.querySelector('pre')?.textContent).toBe(source);
  fireEvent.click(screen.getByRole('button', { name: '收起 YAML' }));
  expect(document.querySelector('pre')).toBeNull();
});

it('preserves malformed and aliased metadata as source without expanding it', () => {
  const { rerender } = render(<ResourceFrontmatter source={'name: [unterminated'} />);
  fireEvent.click(screen.getByRole('button', { name: '查看 YAML' }));
  expect(document.querySelector('pre')?.textContent).toBe('name: [unterminated');
  rerender(<ResourceFrontmatter source={'name: &name unsafe-alias\ndescription: *name'} />);
  expect(document.querySelector('.resource-frontmatter-identity')).toBeNull();
  expect(document.querySelector('pre')?.textContent).toContain('description: *name');
});

it('renders metadata text without interpreting HTML or links', () => {
  render(
    <ResourceFrontmatter
      source={'name: "<img src=x onerror=alert(1)>"\ndescription: "[run](javascript:alert(1))"'}
    />
  );
  expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
  expect(document.querySelector('img, script, a')).toBeNull();
});
