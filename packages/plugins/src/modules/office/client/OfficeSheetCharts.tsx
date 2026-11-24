import { useLayoutEffect, useRef, useState } from 'react';
import type { XlsxSheet } from '@keeco/shared/api/types/office';
import { sheetColumnName } from './officeSheetEditing';

/** Stored chart previews share the worksheet coordinate system and zoom. */
export function OfficeSheetCharts({
  sheet,
  rowStart,
  columnStart
}: {
  sheet: XlsxSheet;
  rowStart: number;
  columnStart: number;
}) {
  const layer = useRef<HTMLSpanElement>(null);
  const [positions, setPositions] = useState<Array<{ left: number; top: number } | undefined>>([]);
  useLayoutEffect(() => {
    if (!sheet.charts?.length) return;
    const host = layer.current?.parentElement;
    const table = host?.querySelector('table');
    if (!host || !table) return;
    const measure = () => {
      const origin = host.getBoundingClientRect();
      const scale = table.getBoundingClientRect().width / (table as HTMLElement).offsetWidth || 1;
      const next = (sheet.charts ?? []).map((chart) => {
        const cell = table.querySelector(
          `[data-focus-cell="${sheetColumnName(chart.column)}${chart.row}"]`
        );
        if (!cell) return undefined;
        const bounds = cell.getBoundingClientRect();
        return {
          left: (bounds.left - origin.left) / scale,
          top: (bounds.top - origin.top) / scale
        };
      });
      setPositions(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(table);
    return () => observer.disconnect();
  }, [sheet, rowStart, columnStart]);
  return (
    <span ref={layer} style={{ display: 'contents' }}>
      {sheet.charts?.map((chart, index) => {
        if (!chart.svg) return null;
        let left = 44;
        for (
          let column = Math.min(columnStart, chart.column);
          column < Math.max(columnStart, chart.column);
          column++
        ) {
          const width = Math.max(
            40,
            (sheet.columnWidths?.[sheetColumnName(column)] ?? 8.54) * 7 + 5
          );
          left += columnStart <= chart.column ? width : -width;
        }
        let top = 27;
        for (let row = Math.min(rowStart, chart.row); row < Math.max(rowStart, chart.row); row++) {
          const height = ((sheet.rowHeights?.[row] ?? 16.8) * 4) / 3;
          top += rowStart <= chart.row ? height : -height;
        }
        return (
          <img
            key={`${chart.name}:${index}`}
            alt={chart.title || chart.name}
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(chart.svg)}`}
            draggable={false}
            width={560}
            height={300}
            style={{
              position: 'absolute',
              left: positions[index]?.left ?? left,
              top: positions[index]?.top ?? top
            }}
          />
        );
      })}
    </span>
  );
}
