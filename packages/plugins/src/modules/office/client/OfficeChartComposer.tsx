import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { TextInput } from '@keeco/components/basic/TextFields';
import { ChoiceInput } from '@keeco/components/basic/SpecialFields';
import { Select as AntSelect, Popover, Button as TextButton } from '@keeco/components/basic';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { OfficeElement } from '@keeco/shared/api/types/office';

export type OfficeChartDraft = {
  chartType: 'column' | 'bar' | 'line' | 'area' | 'pie' | 'doughnut';
  title?: string;
  showLegend?: boolean;
  categories: string[];
  series: { name: string; values: number[] }[];
};

const DEFAULT_CHART: OfficeChartDraft = {
  chartType: 'column',
  get title() {
    return interfaceCopy('季度趋势');
  },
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
    showLegend: element.chart.showLegend,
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
  /** Receives the popover's open state so the trigger can expose aria-expanded. */
  children: ReactNode | ((open: boolean) => ReactNode);
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const initial = useMemo(() => fromElement(element), [element?.elementId, element?.chart]);
  const [open, setOpen] = useState(false);
  const [chartType, setChartType] = useState(initial.chartType);
  const [title, setTitle] = useState(initial.title ?? '');
  const [showLegend, setShowLegend] = useState(initial.showLegend);
  const [categories, setCategories] = useState(initial.categories.join('，'));
  const [series, setSeries] = useState(
    initial.series.map((item) => ({ name: item.name, values: item.values.join('，') }))
  );
  const [error, setError] = useState('');

  useEffect(() => {
    setChartType(initial.chartType);
    setTitle(initial.title ?? '');
    setShowLegend(initial.showLegend);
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
      values: item.values.split(/[,，\n]/).map((value) => {
        const trimmed = value.trim();
        return trimmed === '' ? Number.NaN : Number(trimmed);
      })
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
      ...(showLegend !== undefined ? { showLegend } : {}),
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
          aria-label={element ? interfaceCopy('编辑图表数据') : interfaceCopy('插入图表')}
        >
          <header>
            <strong>
              {element ? interfaceCopy('编辑图表数据') : interfaceCopy('插入原生图表')}
            </strong>
            <small>{interfaceCopy('分类与每组数值需一一对应')}</small>
          </header>
          <div className="office-chart-grid">
            <label>
              {interfaceCopy('图表类型')}
              <AntSelect
                aria-label={interfaceCopy('图表类型')}
                value={String(chartType)}
                onChange={(selectedValue) =>
                  setChartType(selectedValue as OfficeChartDraft['chartType'])
                }
                options={[
                  { value: 'column', label: <>{interfaceCopy('簇状柱形图')}</> },
                  { value: 'bar', label: <>{interfaceCopy('条形图')}</> },
                  { value: 'line', label: <>{interfaceCopy('折线图')}</> },
                  { value: 'area', label: <>{interfaceCopy('面积图')}</> },
                  { value: 'pie', label: <>{interfaceCopy('饼图')}</> },
                  { value: 'doughnut', label: <>{interfaceCopy('圆环图')}</> }
                ]}
              />
            </label>
            <label>
              {interfaceCopy('标题')}
              <TextInput
                aria-label={interfaceCopy('图表标题')}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <label className="office-chart-legend-toggle">
              <ChoiceInput
                type="checkbox"
                aria-label={interfaceCopy('显示图例')}
                checked={showLegend ?? true}
                onChange={(event) => setShowLegend(event.target.checked)}
              />
              {interfaceCopy('显示图例')}
            </label>
          </div>
          <label>
            {interfaceCopy('分类')}
            <TextInput
              aria-label={interfaceCopy('图表分类')}
              value={categories}
              placeholder={interfaceCopy('第一季度，第二季度，第三季度')}
              onChange={(event) => setCategories(event.target.value)}
            />
          </label>
          <div className="office-chart-series">
            {series.map((item, index) => (
              <div key={index} className="office-chart-series-row">
                <TextInput
                  aria-label={interfaceCopy('系列 {{v0}} 名称', { v0: index + 1 })}
                  value={item.name}
                  placeholder={interfaceCopy('系列 {{v0}}', { v0: index + 1 })}
                  onChange={(event) =>
                    setSeries((items) =>
                      items.map((current, position) =>
                        position === index ? { ...current, name: event.target.value } : current
                      )
                    )
                  }
                />
                <TextInput
                  aria-label={interfaceCopy('系列 {{v0}} 数值', { v0: index + 1 })}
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
                <ConfirmActionButton
                  autoInsertSpace={false}
                  htmlType="button"
                  aria-label={interfaceCopy('删除系列 {{v0}}', { v0: index + 1 })}
                  disabled={series.length <= 1}
                  confirmTitle={`删除系列 ${index + 1}？`}
                  confirmContent="此系列的名称和数值将从当前图表草稿中移除。"
                  onConfirm={() =>
                    setSeries((items) => items.filter((_, position) => position !== index))
                  }
                  type="text"
                >
                  <Trash2 size={13} />
                </ConfirmActionButton>
              </div>
            ))}
          </div>
          <footer>
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              disabled={series.length >= 6}
              onClick={() =>
                setSeries((items) => [...items, { name: `系列 ${items.length + 1}`, values: '' }])
              }
              type="text"
            >
              <Plus size={13} />
              {interfaceCopy('添加系列')}
            </TextButton>
            <StatusNotice as="span" tone="error">
              {error}
            </StatusNotice>
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              className="is-primary"
              onClick={submit}
              type="text"
            >
              {element ? interfaceCopy('更新图表') : interfaceCopy('插入图表')}
            </TextButton>
          </footer>
        </section>
      }
    >
      {typeof children === 'function' ? children(open) : children}
    </Popover>
  );
}
