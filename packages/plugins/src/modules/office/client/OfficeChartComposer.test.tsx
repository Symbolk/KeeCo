import { selectOption, selectedOption } from '@keeco/shared/test/selectOption';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfficeChartComposer } from './OfficeChartComposer';

afterEach(cleanup);

it('validates category/value alignment and submits structured native chart data', async () => {
  const onSubmit = vi.fn();
  render(
    <OfficeChartComposer onSubmit={onSubmit}>
      <button type="button">图表</button>
    </OfficeChartComposer>
  );
  fireEvent.click(screen.getByRole('button', { name: '图表' }));
  expect(
    document.querySelector('.office-float-overlay.office-chart-composer-overlay')
  ).toBeTruthy();
  const composer = screen.getByRole('region', { name: '插入图表' });
  await selectOption(within(composer).getByLabelText('图表类型'), '折线图');
  fireEvent.change(within(composer).getByLabelText('图表分类'), {
    target: { value: '一月，二月，三月' }
  });
  fireEvent.change(within(composer).getByLabelText('系列 1 名称'), { target: { value: '收入' } });
  fireEvent.change(within(composer).getByLabelText('系列 1 数值'), {
    target: { value: '12，18，25' }
  });
  fireEvent.change(within(composer).getByLabelText('系列 2 名称'), { target: { value: '成本' } });
  fireEvent.change(within(composer).getByLabelText('系列 2 数值'), {
    target: { value: '8，11，14' }
  });
  fireEvent.click(within(composer).getByRole('button', { name: '插入图表' }));
  expect(onSubmit).toHaveBeenCalledWith({
    chartType: 'line',
    title: '季度趋势',
    categories: ['一月', '二月', '三月'],
    series: [
      { name: '收入', values: [12, 18, 25] },
      { name: '成本', values: [8, 11, 14] }
    ]
  });
});

it('toggles the chart legend and includes it in the draft', () => {
  const onSubmit = vi.fn();
  render(
    <OfficeChartComposer
      element={{
        elementId: 'chart-1',
        kind: 'chart',
        name: 'Chart 1',
        capability: 'editableVerified',
        text: '',
        paragraphs: [],
        chart: {
          kind: 'column',
          title: '趋势',
          showLegend: true,
          categories: ['Q1', 'Q2'],
          series: [{ name: '收入', values: [12, 18], color: '#396FC5' }]
        }
      }}
      onSubmit={onSubmit}
    >
      <button type="button">编辑数据</button>
    </OfficeChartComposer>
  );
  fireEvent.click(screen.getByRole('button', { name: '编辑数据' }));
  const composer = screen.getByRole('region', { name: '编辑图表数据' });
  const legend = within(composer).getByLabelText('显示图例') as HTMLInputElement;
  expect(legend.checked).toBe(true);
  fireEvent.click(legend);
  fireEvent.click(within(composer).getByRole('button', { name: '更新图表' }));
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({ showLegend: false, chartType: 'column', categories: ['Q1', 'Q2'] })
  );
});

it('opens an existing chart for data editing', () => {
  const onSubmit = vi.fn();
  render(
    <OfficeChartComposer
      element={{
        elementId: 'chart-1',
        kind: 'chart',
        name: 'Chart 1',
        capability: 'editableVerified',
        text: '',
        paragraphs: [],
        chart: {
          kind: 'pie',
          title: '渠道占比',
          categories: ['线上', '线下'],
          series: [{ name: '占比', values: [65, 35], color: '#396FC5' }]
        }
      }}
      onSubmit={onSubmit}
    >
      <button type="button">编辑数据</button>
    </OfficeChartComposer>
  );
  fireEvent.click(screen.getByRole('button', { name: '编辑数据' }));
  const composer = screen.getByRole('region', { name: '编辑图表数据' });
  expect(selectedOption(within(composer).getByLabelText('图表类型'))).toBe('饼图');
  expect((within(composer).getByLabelText('图表分类') as HTMLInputElement).value).toBe(
    '线上，线下'
  );
});
