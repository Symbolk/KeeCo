import { A2uiLitElement, basicCatalog, type LitComponentApi } from '@a2ui/lit/v0_9';
import { Catalog } from '@a2ui/web_core/v0_9';
import { html, nothing } from 'lit';
import { init, use, type EChartsType } from 'echarts/core';
import { BarChart, LineChart, PieChart } from 'echarts/charts';
import { AriaComponent, GridComponent, TooltipComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import {
  sessionA2uiCatalogId,
  sessionChartApi,
  sessionChartDataSchema
} from '@keeco/contracts/session-a2ui';

use([BarChart, LineChart, PieChart, AriaComponent, GridComponent, TooltipComponent, SVGRenderer]);

/** Uses the upstream controller for bindings and lifecycle. Only declarative
 * data enters ECharts; no model-provided options, HTML, or executable code. */
class SessionA2uiChart extends A2uiLitElement<typeof sessionChartApi> {
  protected readonly api = sessionChartApi;
  private chart?: EChartsType;
  private observer?: ResizeObserver;

  private data() {
    return sessionChartDataSchema.safeParse(this.controller?.props?.chartData);
  }

  render() {
    const props = this.controller?.props;
    if (!props) return nothing;
    const data = this.data();
    if (!data.success) return html`<p role="alert">图表数据无效，无法绘制。</p>`;
    const invalidPie =
      ['pie', 'doughnut'].includes(props.type) && data.data.some((entry) => entry.value < 0);
    return html`<figure style="margin:0;width:100%;min-width:0">
      ${props.title ? html`<figcaption>${props.title}</figcaption>` : nothing}
      ${
        invalidPie
          ? html`<p role="status">饼图无法表示负值，请查看原始数据。</p>`
          : data.data.length === 0
            ? html`<p role="status">暂无图表数据。</p>`
            : html`<div
                data-chart
                role="img"
                aria-label=${props.title ?? '图表'}
                style="width:100%;height:320px"
              ></div>`
      }
      <details>
        <summary>查看图表数据</summary>
        <table class="sess-surface-table">
          <thead>
            <tr>
              <th>项目</th>
              <th>数值</th>
            </tr>
          </thead>
          <tbody>
            ${data.data.map(
              (entry) =>
                html`<tr>
                  <th scope="row">${entry.label}</th>
                  <td>${entry.value}</td>
                </tr>`
            )}
          </tbody>
        </table>
      </details>
    </figure>`;
  }

  protected updated() {
    const host = this.renderRoot.querySelector<HTMLDivElement>('[data-chart]');
    const data = this.data();
    const props = this.controller?.props;
    if (!host || !data.success || !props) {
      this.disposeChart();
      return;
    }
    if (!this.chart || this.chart.getDom() !== host) {
      this.disposeChart();
      this.chart = init(host, undefined, {
        renderer: 'svg',
        width: host.clientWidth || 640,
        height: 320
      });
      if (typeof ResizeObserver !== 'undefined') {
        this.observer = new ResizeObserver(() =>
          this.chart?.resize({ width: host.clientWidth || 640 })
        );
        this.observer.observe(host);
      }
    }
    const pie = props.type === 'pie' || props.type === 'doughnut';
    this.chart.setOption(
      {
        animation: false,
        // Cartesian charts add a category index internally. The submitted
        // data has label/value pairs; that coordinate is not another value.
        aria: { enabled: true, ...(pie ? {} : { label: { data: { excludeDimensionId: [0] } } }) },
        tooltip: { trigger: pie ? 'item' : 'axis', renderMode: 'richText', confine: true },
        ...(pie
          ? {}
          : {
              grid: { left: 24, right: 24, top: 24, bottom: 24, containLabel: true },
              xAxis: { type: 'category', data: data.data.map((entry) => entry.label) },
              yAxis: { type: 'value' }
            }),
        series: [
          {
            type: pie ? 'pie' : props.type,
            ...(pie ? { radius: props.type === 'doughnut' ? ['40%', '65%'] : '65%' } : {}),
            data: data.data.map((entry) => ({ name: entry.label, value: entry.value }))
          }
        ]
      },
      { notMerge: true }
    );
  }

  private disposeChart() {
    this.observer?.disconnect();
    this.observer = undefined;
    this.chart?.dispose();
    this.chart = undefined;
  }

  disconnectedCallback() {
    this.disposeChart();
    super.disconnectedCallback();
  }
}

export const sessionA2uiCatalog = new Catalog<LitComponentApi>(
  sessionA2uiCatalogId,
  'v0.9',
  [
    ...basicCatalog.components.values(),
    { ...sessionChartApi, tagName: 'keeco-a2ui-chart', element: SessionA2uiChart }
  ],
  [...basicCatalog.functions.values()],
  basicCatalog.themeSchema
);
