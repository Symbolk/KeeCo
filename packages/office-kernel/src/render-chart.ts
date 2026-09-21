import { attr, directChildren, elementsByNs, NS, type XmlElement } from './xml.js';

export type ChartKind = 'bar' | 'column' | 'line' | 'pie' | 'area' | 'doughnut';

export interface DisplayChart {
  kind: ChartKind;
  title?: string | undefined;
  categories: string[];
  series: Array<{ name: string; values: number[]; color: string }>;
}

export interface DisplaySmartArt {
  nodes: Array<{ text: string; fill: string }>;
}

const PALETTE = ['#4F81BD', '#C0504D', '#9BBB59', '#8064A2', '#4BACC6', '#F79646'];

function xmlText(node: XmlElement | undefined): string {
  if (!node) return '';
  let out = '';
  for (const child of node.children) {
    if (child.kind === 'text') out += child.text;
    else if (child.kind === 'element') out += xmlText(child);
  }
  return out;
}

function cacheValues(host: XmlElement | undefined, tag: 'v'): string[] {
  if (!host) return [];
  return elementsByNs(host, NS.chart, 'pt').map((point) =>
    xmlText(directChildren(point, NS.chart, tag)[0])
  );
}

function seriesOf(plot: XmlElement, _kind: ChartKind): DisplayChart['series'] {
  return elementsByNs(plot, NS.chart, 'ser')
    .map((series, index) => {
      const tx = elementsByNs(series, NS.chart, 'tx')[0];
      const name =
        cacheValues(tx && elementsByNs(tx, NS.chart, 'strCache')[0], 'v')[0] ??
        xmlText(tx && directChildren(tx, NS.chart, 'v')[0]) ??
        xmlText(tx) ??
        `系列 ${index + 1}`;
      const values = cacheValues(
        elementsByNs(series, NS.chart, 'numCache')[0] ?? elementsByNs(series, NS.chart, 'val')[0],
        'v'
      )
        .map((item) => Number(item))
        .map((item) => (Number.isFinite(item) ? item : 0));
      const color = attr(elementsByNs(series, NS.drawing, 'srgbClr')[0] ?? series, 'val');
      return {
        name: name.trim() || `系列 ${index + 1}`,
        values,
        color:
          color && /^[0-9A-Fa-f]{6}$/.test(color) ? `#${color}` : PALETTE[index % PALETTE.length]!
      };
    })
    .filter((series) => series.values.length);
}

export function parseChart(chartRoot: XmlElement): DisplayChart | undefined {
  const plot = elementsByNs(chartRoot, NS.chart, 'plotArea')[0];
  if (!plot) return undefined;
  const kinds: Array<[string, ChartKind]> = [
    ['barChart', 'bar'],
    ['bar3DChart', 'bar'],
    ['lineChart', 'line'],
    ['line3DChart', 'line'],
    ['pieChart', 'pie'],
    ['pie3DChart', 'pie'],
    ['doughnutChart', 'doughnut'],
    ['areaChart', 'area'],
    ['area3DChart', 'area'],
    ['colChart', 'column']
  ];
  let kind: ChartKind | undefined;
  let host: XmlElement | undefined;
  for (const [name, next] of kinds) {
    const node = directChildren(plot, NS.chart, name)[0] ?? elementsByNs(plot, NS.chart, name)[0];
    if (node) {
      kind =
        name === 'barChart' || name === 'bar3DChart'
          ? attr(directChildren(node, NS.chart, 'barDir')[0] ?? node, 'val') === 'col'
            ? 'column'
            : next
          : next;
      host = node;
      break;
    }
  }
  if (!kind || !host) return undefined;
  if (kind === 'bar') {
    const dir = attr(directChildren(host, NS.chart, 'barDir')[0] ?? host, 'val');
    if (dir === 'col') kind = 'column';
  }
  const series = seriesOf(host, kind);
  if (!series.length) return undefined;
  const firstSeries = elementsByNs(host, NS.chart, 'ser')[0];
  const categoryHost = firstSeries && elementsByNs(firstSeries, NS.chart, 'cat')[0];
  const categories = cacheValues(
    categoryHost && (elementsByNs(categoryHost, NS.chart, 'strCache')[0] ?? categoryHost),
    'v'
  );
  const width = Math.max(...series.map((item) => item.values.length), categories.length);
  const title = xmlText(elementsByNs(chartRoot, NS.chart, 'title')[0]).trim() || undefined;
  return {
    kind,
    title,
    categories: Array.from({ length: width }, (_, index) => categories[index] || `${index + 1}`),
    series: series.map((item) => ({
      ...item,
      values: Array.from({ length: width }, (_, index) => item.values[index] ?? 0)
    }))
  };
}

export function parseSmartArt(dataRoot: XmlElement): DisplaySmartArt | undefined {
  const points = elementsByNs(dataRoot, NS.diagram, 'pt').filter((point) => {
    const type = attr(point, 'type') ?? 'node';
    return type === 'node' || type === '';
  });
  const nodes = points
    .map((point, index) => {
      const text = xmlText(
        directChildren(point, NS.diagram, 't')[0] ?? elementsByNs(point, NS.drawing, 't')[0]
      ).trim();
      return {
        text: text || `节点 ${index + 1}`,
        fill: PALETTE[index % PALETTE.length]!
      };
    })
    .filter((node) => node.text);
  return nodes.length ? { nodes } : undefined;
}

export function chartHasUnsupportedType(chartRoot: XmlElement): string | undefined {
  const plot = elementsByNs(chartRoot, NS.chart, 'plotArea')[0];
  if (!plot) return 'chart.unknown';
  const names = plot.children
    .filter((child): child is XmlElement => child.kind === 'element')
    .map((child) => child.localName);
  const supported =
    /^(barChart|bar3DChart|lineChart|line3DChart|pieChart|pie3DChart|doughnutChart|areaChart|area3DChart)$/;
  const hit = names.find((name) => name.endsWith('Chart') && !supported.test(name));
  return hit ? `chart.${hit}` : undefined;
}
