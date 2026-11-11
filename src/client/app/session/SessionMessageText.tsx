import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { remarkLineBreakTags } from '@keeco/plugins/builtin/sessions/client/remarkLineBreakTags';
import SessionCodeBlock from './SessionCodeBlock';
import { agentVisibleText } from '../pages/agentVisibleText';

/** Text output cannot create controls, execute HTML or publish a GenUI surface. */
export default function SessionMessageText({
  text,
  streaming = false
}: {
  text: string;
  streaming?: boolean;
}) {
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
        {agentVisibleText(text, streaming)}
      </ReactMarkdown>
    </div>
  );
}
