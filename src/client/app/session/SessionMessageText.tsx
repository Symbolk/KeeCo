import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { remarkLineBreakTags } from '@keeco/plugins/builtin/sessions/client/remarkLineBreakTags';
import SessionCodeBlock from './SessionCodeBlock';
import { agentVisibleText } from '../pages/agentVisibleText';

/** Text output cannot create controls, execute HTML or publish a GenUI surface. */
export default function SessionMessageText({
  text,
  finalAnswer = false,
  streaming = false
}: {
  text: string;
  finalAnswer?: boolean;
  streaming?: boolean;
}) {
  let markdown = agentVisibleText(text, streaming);
  // Some finish-tool summaries encode a whole numbered list on a single line.
  // Only recover its Markdown boundaries, leaving ordinary escapes and code intact.
  if (finalAnswer && !/[\r\n`]/.test(markdown) && /\\n\\n1[.)] .+?\\n2[.)] /.test(markdown)) {
    markdown = markdown.replace(/\\n\\n|\\n(?=\d+[.)] )/g, (match) =>
      match === '\\n\\n' ? '\n\n' : '\n'
    );
  }
  return (
    <div className="sess-message-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkLineBreakTags]}
        skipHtml
        components={{
          pre: SessionCodeBlock,
          table: ({ children }) => (
            <div className="sess-markdown-table">
              <table>{children}</table>
            </div>
          ),
          a: ({ href, children }) => (
            <a
              href={href}
              target={href?.startsWith('/session') ? undefined : '_blank'}
              rel="noopener noreferrer"
            >
              {children}
            </a>
          )
        }}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
