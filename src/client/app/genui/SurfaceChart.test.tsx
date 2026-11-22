import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import SurfaceChart from './SurfaceChart';

afterEach(cleanup);
it.each(['line', 'bar', 'pie'] as const)(
  'renders %s marks and preserves the supplied numeric values',
  (chartKind) => {
    const { container } = render(
      <SurfaceChart
        chartKind={chartKind}
        component="chart"
        series={[
          {
            name: '测试数据',
            points: [
              { x: 1, y: 2 },
              { x: 2, y: 5 },
              { x: 3, y: 3 }
            ]
          }
        ]}
      />
    );
    expect(screen.getByRole('img')).toBeTruthy();
    expect(container.querySelectorAll('svg path').length).toBeGreaterThan(0);
    expect(
      screen
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.textContent)
    ).toEqual(['测试数据12', '测试数据25', '测试数据33']);
  }
);
it('does not turn negative values into misleading pie slices', () => {
  const { container } = render(
    <SurfaceChart
      chartKind="pie"
      component="chart"
      series={[{ name: '余额', points: [{ x: 1, y: -2 }] }]}
    />
  );
  expect(screen.getByRole('status').textContent).toContain('负值');
  expect(container.querySelector('svg[role="img"]')).toBeNull();
  expect(screen.getByText('-2')).toBeTruthy();
});
