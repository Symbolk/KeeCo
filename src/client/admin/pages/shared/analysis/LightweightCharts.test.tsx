import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LightweightDonutChart, LightweightTrendChart } from './LightweightCharts';

afterEach(cleanup);

describe('LightweightCharts', () => {
  it('renders an accessible combined trend without a canvas dependency', () => {
    render(
      <LightweightTrendChart
        ariaLabel="调用趋势"
        color="#7c3aed"
        data={[
          { x: '07-19', y: 12 },
          { x: '07-20', y: 24 }
        ]}
        mode="both"
        valueFormatter={(value) => `${value} 次`}
      />
    );

    expect(screen.getByRole('img', { name: '调用趋势' })).toBeTruthy();
    expect(document.querySelectorAll('[data-chart-bar]')).toHaveLength(2);
    expect(document.querySelectorAll('[data-chart-hit]')).toHaveLength(2);
    expect(document.querySelector('[data-chart-area]')).toBeTruthy();
    expect(document.querySelector('canvas')).toBeNull();
  });

  it('shows an HTML tooltip when hovering a full-slot hit area', () => {
    render(
      <LightweightTrendChart
        ariaLabel="面积趋势"
        color="#7c3aed"
        data={[
          { x: '07-19', y: 12 },
          { x: '07-20', y: 24 }
        ]}
        mode="area"
        valueFormatter={(value) => `${value} 次`}
      />
    );

    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.mouseEnter(document.querySelector('[data-chart-hit="07-20"]')!);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.textContent).toContain('07-20');
    expect(tooltip.textContent).toContain('24 次');
  });

  it('uses the cost-aware axis formatter instead of count-style K labels', () => {
    render(
      <LightweightTrendChart
        ariaLabel="费用趋势"
        axisFormatter={(value) => `￥${value.toFixed(0)}`}
        color="#7c3aed"
        data={[
          { x: '07-19', y: 50 },
          { x: '07-20', y: 80 }
        ]}
        mode="area"
      />
    );

    const labels = [...document.querySelectorAll('.analysis-light-chart-axis-label')].map(
      (node) => node.textContent
    );
    expect(labels.some((label) => label?.includes('K'))).toBe(false);
    expect(labels.some((label) => label?.includes('￥'))).toBe(true);
  });
  it('encodes column opacity by relative heat when enabled', () => {
    render(
      <LightweightTrendChart
        ariaLabel="活跃热力趋势"
        color="#7c3aed"
        data={[
          { x: '07-19', y: 10 },
          { x: '07-20', y: 40 }
        ]}
        heatEncode
        mode="column"
      />
    );

    const bars = [...document.querySelectorAll('[data-chart-bar]')];
    expect(bars).toHaveLength(2);
    const low = Number(bars[0]?.getAttribute('opacity'));
    const high = Number(bars[1]?.getAttribute('opacity'));
    expect(high).toBeGreaterThan(low);
  });

  it('renders donut segments and a readable legend', () => {
    render(
      <LightweightDonutChart
        ariaLabel="模型构成"
        data={[
          { x: '模型 A', y: 70 },
          { x: '模型 B', y: 30 }
        ]}
        valueFormatter={(value) => `${value}%`}
      />
    );

    expect(screen.getByRole('img', { name: '模型构成' })).toBeTruthy();
    expect(document.querySelectorAll('[data-chart-segment]')).toHaveLength(2);
    expect(screen.getByText('模型 A')).toBeTruthy();
    expect(screen.getByText('70%')).toBeTruthy();
  });
});
