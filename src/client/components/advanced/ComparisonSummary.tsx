import type { ReactNode } from 'react';
import './ComparisonSummary.css';

export interface ComparisonSummaryRow {
  key: string;
  label: ReactNode;
  current: ReactNode;
  next: ReactNode;
  change: ReactNode;
}

/** Keep the full before/after values readable even inside a narrow overlay. */
export function ComparisonSummary({
  label,
  rows,
  headings = ['配置项', '当前值', '新值', '变更']
}: {
  label: string;
  rows: ComparisonSummaryRow[];
  headings?: readonly [string, string, string, string];
}) {
  return (
    <div className="keeco-comparison-summary">
      <table aria-label={label}>
        <thead>
          <tr>
            {headings.map((heading) => (
              <th key={heading} scope="col">
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.label}</th>
              {[row.current, row.next, row.change].map((value, index) => (
                <td key={index}>
                  <span className="keeco-comparison-label" aria-hidden="true">
                    {headings[index + 1]}
                  </span>
                  <div className="keeco-comparison-value">{value}</div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
