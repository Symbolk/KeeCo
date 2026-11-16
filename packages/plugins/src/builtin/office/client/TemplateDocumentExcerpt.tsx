import { interfaceCopy } from '@keeco/shared/interfaceCopy';

export function TemplateDocumentExcerpt({
  format,
  rows
}: {
  format: 'docx' | 'xlsx';
  rows: string[][];
}) {
  if (!rows.length) return null;
  return (
    <section className="template-excerpt">
      <h2>{interfaceCopy(format === 'docx' ? '正文节选' : '工作表节选')}</h2>
      {format === 'docx' ? (
        <div className="template-excerpt-mat">
          <article className="template-excerpt-paper">
            {rows.map(([style, text], i) => (
              <p key={i} data-style={style?.toLowerCase()}>
                {text}
              </p>
            ))}
          </article>
        </div>
      ) : (
        <div className="template-excerpt-sheet">
          <table aria-label={interfaceCopy('工作表节选')}>
            <thead>
              <tr>
                <td />
                {rows[0]?.map((_, i) => (
                  <th key={i} scope="col">
                    {String.fromCharCode(65 + i)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  <th scope="row">{i + 1}</th>
                  {row.map((cell, j) => (
                    <td key={j}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
