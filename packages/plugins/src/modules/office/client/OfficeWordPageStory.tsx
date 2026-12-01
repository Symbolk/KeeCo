import type { WordPageStoryParagraph } from '@keeco/client-ui/office';

export function OfficeWordPageStory({
  kind,
  paragraphs,
  pageNumber,
  label
}: {
  kind: 'header' | 'footer';
  paragraphs?: WordPageStoryParagraph[];
  pageNumber: number;
  label: string;
}) {
  if (!paragraphs?.length) return null;
  const Tag = kind === 'header' ? 'header' : 'footer';
  return (
    <Tag className={`office-word-story is-${kind}`} aria-label={label}>
      {paragraphs.map((paragraph, index) => {
        const pageNumberOnly =
          paragraph.runs.some((run) => 'field' in run) &&
          paragraph.runs.every((run) => 'field' in run || run.text.trim() === '');
        return (
          <p
            key={index}
            className={pageNumberOnly ? 'is-page-number' : undefined}
            style={{
              textAlign: pageNumberOnly ? 'center' : paragraph.align,
              borderBottom: paragraph.rule ? '1px solid currentColor' : undefined
            }}
          >
            {paragraph.runs.map((run, runIndex) =>
              'field' in run ? (
                <span key={runIndex} data-word-page-field>
                  {pageNumber}
                </span>
              ) : (
                run.text
              )
            )}
          </p>
        );
      })}
    </Tag>
  );
}
