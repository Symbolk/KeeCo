import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ModelOriginMark } from './ModelOriginMark';

afterEach(cleanup);
it.each([
  ['cloud-enterprise', '云端企业模型', '.lucide-building2'],
  ['cloud-personal', '云端个人模型', '.lucide-cloud']
] as const)('renders an accessible distinct mark for %s', (origin, label, icon) => {
  render(<ModelOriginMark origin={origin} />);
  expect(screen.getByRole('img', { name: label }).querySelector(icon)).toBeTruthy();
});
it('does not infer a personal origin from a missing enterprise flag', () => {
  const { rerender } = render(<ModelOriginMark enterpriseProvided={false} />);
  expect(screen.queryByRole('img')).toBeNull();
  rerender(<ModelOriginMark enterpriseProvided origin="cloud-personal" />);
  expect(screen.getByRole('img', { name: '云端个人模型' })).toBeTruthy();
});

it('omits the origin mark for device-owned connections', () => {
  render(<ModelOriginMark origin="local-personal" />);
  expect(screen.queryByRole('img')).toBeNull();
});
