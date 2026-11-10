import type { ReactNode } from 'react';
import './ComparisonSummary.css';

export interface ComparisonSummaryRow {
  key: string;
  label: ReactNode;
  current: ReactNode;
  next: ReactNode;
  change: ReactNode;
}

/** Keep current and proposed values side by side, including in a narrow overlay. */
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
            {headings.slice(0, 3).map((heading) => (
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
              <td>{row.current}</td>
              <td>
                {row.next}
                <small>
                  <span className="keeco-comparison-change-label">{headings[3]}：</span>
                  {row.change}
                </small>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
