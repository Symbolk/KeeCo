import ReactMarkdown from 'react-markdown';

/** Question content is readable text, never active HTML or embedded media. */
export function AskQuestionText({
  children,
  className = ''
}: {
  children: string;
  className?: string;
}) {
  return (
    <div className={`sess-question-text ${className}`}>
      <ReactMarkdown
        allowedElements={['p', 'strong', 'em', 'code', 'ul', 'ol', 'li', 'br']}
        unwrapDisallowed
        skipHtml
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
