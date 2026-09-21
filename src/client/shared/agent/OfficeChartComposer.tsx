import { Popover } from 'antd';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { OfficeElement } from '../api/office';

export type OfficeChartDraft = {
  chartType: 'column' | 'bar' | 'line' | 'area' | 'pie' | 'doughnut';
  title?: string;
  categories: string[];
  series: { name: string; values: number[] }[];
};

const DEFAULT_CHART: OfficeChartDraft = {
  chartType: 'column',
  title: '季度趋势',
  categories: ['第一季度', '第二季度', '第三季度', '第四季度'],
  series: [
    { name: '本期', values: [24, 36, 42, 58] },
    { name: '同期', values: [20, 28, 34, 43] }
  ]
};

function fromElement(element?: OfficeElement): OfficeChartDraft {
  if (!element?.chart) return DEFAULT_CHART;
  return {
    chartType: element.chart.kind,
    title: element.chart.title,
    categories: element.chart.categories,
    series: element.chart.series.map((series) => ({
      name: series.name,
      values: series.values
    }))
  };
}

export function OfficeChartComposer({
  element,
  disabled,
  onSubmit,
  children
}: {
  element?: OfficeElement;
  disabled?: boolean;
  onSubmit: (draft: OfficeChartDraft) => void;
  children: ReactNode;
}) {
  const initial = useMemo(() => fromElement(element), [element?.elementId, element?.chart]);
  const [open, setOpen] = useState(false);
  const [chartType, setChartType] = useState(initial.chartType);
  const [title, setTitle] = useState(initial.title ?? '');
  const [categories, setCategories] = useState(initial.categories.join('，'));
  const [series, setSeries] = useState(
    initial.series.map((item) => ({ name: item.name, values: item.values.join('，') }))
  );
  const [error, setError] = useState('');

  useEffect(() => {
    setChartType(initial.chartType);
    setTitle(initial.title ?? '');
    setCategories(initial.categories.join('，'));
    setSeries(initial.series.map((item) => ({ name: item.name, values: item.values.join('，') })));
    setError('');
  }, [initial]);

  const submit = () => {
    const nextCategories = categories
      .split(/[,，\n]/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (!nextCategories.length || nextCategories.length > 12) {
      setError('分类需要 1–12 项，用逗号分隔。');
      return;
    }
    const nextSeries = series.map((item) => ({
      name: item.name.trim(),
      values: item.values.split(/[,，\n]/).map((value) => Number(value.trim()))
    }));
    if (
      !nextSeries.length ||
      nextSeries.some(
        (item) =>
          !item.name ||
          item.values.length !== nextCategories.length ||
          item.values.some((value) => !Number.isFinite(value))
      )
    ) {
      setError(`每个系列都要有名称，并填写 ${nextCategories.length} 个数字。`);
      return;
    }
    onSubmit({
      chartType,
      ...(title.trim() ? { title: title.trim() } : {}),
      categories: nextCategories,
      series: nextSeries
    });
    setOpen(false);
    setError('');
  };

  return (
    <Popover
      trigger="click"
      placement="bottomLeft"
      open={open}
      onOpenChange={(value) => !disabled && setOpen(value)}
      classNames={{ root: 'office-float-overlay office-chart-composer-overlay' }}
      content={
        <section
          className="office-chart-composer"
          aria-label={element ? '编辑图表数据' : '插入图表'}
        >
          <header>
            <strong>{element ? '编辑图表数据' : '插入原生图表'}</strong>
            <small>分类与每组数值需一一对应</small>
          </header>
          <div className="office-chart-grid">
            <label>
              图表类型
              <select
                aria-label="图表类型"
                value={chartType}
                onChange={(event) =>
                  setChartType(event.target.value as OfficeChartDraft['chartType'])
                }
              >
                <option value="column">簇状柱形图</option>
                <option value="bar">条形图</option>
                <option value="line">折线图</option>
                <option value="area">面积图</option>
                <option value="pie">饼图</option>
                <option value="doughnut">圆环图</option>
              </select>
            </label>
            <label>
              标题
              <input
                aria-label="图表标题"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
          </div>
          <label>
            分类
            <input
              aria-label="图表分类"
              value={categories}
              placeholder="第一季度，第二季度，第三季度"
              onChange={(event) => setCategories(event.target.value)}
            />
          </label>
          <div className="office-chart-series">
            {series.map((item, index) => (
              <div key={index} className="office-chart-series-row">
                <input
                  aria-label={`系列 ${index + 1} 名称`}
                  value={item.name}
                  placeholder={`系列 ${index + 1}`}
                  onChange={(event) =>
                    setSeries((items) =>
                      items.map((current, position) =>
                        position === index ? { ...current, name: event.target.value } : current
                      )
                    )
                  }
                />
                <input
                  aria-label={`系列 ${index + 1} 数值`}
                  value={item.values}
                  placeholder="20，35，48"
                  onChange={(event) =>
                    setSeries((items) =>
                      items.map((current, position) =>
                        position === index ? { ...current, values: event.target.value } : current
                      )
                    )
                  }
                />
                <button
                  type="button"
                  aria-label={`删除系列 ${index + 1}`}
                  disabled={series.length <= 1}
                  onClick={() =>
                    setSeries((items) => items.filter((_, position) => position !== index))
                  }
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
          <footer>
            <button
              type="button"
              disabled={series.length >= 6}
              onClick={() =>
                setSeries((items) => [...items, { name: `系列 ${items.length + 1}`, values: '' }])
              }
            >
              <Plus size={13} />
              添加系列
            </button>
            <span>{error}</span>
            <button type="button" className="is-primary" onClick={submit}>
              {element ? '更新图表' : '插入图表'}
            </button>
          </footer>
        </section>
      }
    >
      {children}
    </Popover>
  );
}
