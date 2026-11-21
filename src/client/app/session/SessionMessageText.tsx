import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import type { Element, Text } from 'hast';
import { useMemo } from 'react';
import {
  AttachmentDownload,
  InlineAttachmentImage,
  SessionImage,
  SessionLinkCard,
  attachmentLinkId,
  attachmentDownloadUrl
} from './SessionMedia';
import { useRemoteSession } from './SessionAccess';
import { interfaceCopy as copy } from '../../shared/interfaceCopy';
import remarkGfm from 'remark-gfm';
import { remarkMemberTables } from './remarkMemberTables';
import { remarkLineBreakTags } from '@keeco/plugins/sessions/client/remarkLineBreakTags';
import SessionCodeBlock from './SessionCodeBlock';
import { agentVisibleText } from '../pages/agentVisibleText';

function articleLink(node?: Element) {
  if (node?.tagName !== 'a' || node.children.some((child) => child.type !== 'text')) return;
  const href = node.properties.href;
  if (typeof href !== 'string' || !/^https?:\/\//i.test(href)) return;
  try {
    const url = new URL(href);
    if (url.username || url.password) return;
  } catch {
    return;
  }
  const title = (node.children as Text[]).map((child) => child.value).join('');
  return title ? { href, title } : undefined;
}

/** Block previews preserve the surrounding Markdown and never fetch link metadata. */
export default function SessionMessageText({
  text,
  deliveredFileIds,
  downloadFile,
  finalAnswer = false,
  memberReport = false,
  sourceListCards = false,
  streaming = false
}: {
  text: string;
  deliveredFileIds?: readonly string[] | undefined;
  downloadFile?: { artifactId: string; fileName?: string } | undefined;
  finalAnswer?: boolean;
  memberReport?: boolean;
  streaming?: boolean;
  sourceListCards?: boolean;
}) {
  let markdown = agentVisibleText(text, streaming);
  // Some finish-tool summaries encode a whole numbered list on a single line.
  // Only recover its Markdown boundaries, leaving ordinary escapes and code intact.
  if (finalAnswer && !/[\r\n`]/.test(markdown) && /\\n\\n1[.)] .+?\\n2[.)] /.test(markdown)) {
    markdown = markdown.replace(/\\n\\n|\\n(?=\d+[.)] )/g, (match) =>
      match === '\\n\\n' ? '\n\n' : '\n'
    );
  }
  const remote = useRemoteSession();
  const components = useMemo<Components>(
    () => ({
      pre: SessionCodeBlock,
      table: ({ children }) => (
        <div className="sess-markdown-table">
          <table>{children}</table>
        </div>
      ),
      p: ({ node, children }) => {
        const sole = node?.children.length === 1 ? node.children[0] : undefined;
        if (sole?.type === 'element') {
          if (
            sole.tagName === 'img' &&
            typeof sole.properties.src === 'string' &&
            (attachmentLinkId(sole.properties.src) || /^https?:\/\//i.test(sole.properties.src))
          ) {
            return (
              <SessionImage
                key={sole.properties.src}
                src={sole.properties.src}
                caption={String(sole.properties.alt || copy('图片'))}
              />
            );
          }
          const link = articleLink(sole);
          if (link) return <SessionLinkCard {...link} />;
        }
        return <p>{children}</p>;
      },
      li: ({ node, children, ...props }) => {
        // The brief renderer retains citation key, date and publisher in the originals list.
        const [meta, last] = node?.children ?? [];
        if (
          sourceListCards &&
          node?.children.length === 2 &&
          meta?.type === 'text' &&
          last?.type === 'element' &&
          /^[^·\n]+ · \d{4}-\d{2}-\d{2} · .+ · $/.test(meta.value)
        ) {
          const link = articleLink(last);
          if (link)
            return (
              <li className="sess-source-item">
                <SessionLinkCard {...link} detail={meta.value.slice(0, -3)} />
              </li>
            );
        }
        return <li {...props}>{children}</li>;
      },
      img: ({ src, alt }) => {
        const id = typeof src === 'string' ? attachmentLinkId(src) : undefined;
        return remote && id ? (
          <InlineAttachmentImage id={id} alt={alt ?? ''} />
        ) : (
          <img src={src} alt={alt ?? ''} loading="lazy" />
        );
      },
      a: ({ href, children }) => {
        const id = attachmentLinkId(href);
        if (id && downloadFile?.artifactId === id)
          return (
            <AttachmentDownload
              id={id}
              {...(downloadFile.fileName ? { name: downloadFile.fileName } : {})}
            >
              {children}
            </AttachmentDownload>
          );
        return remote && id ? (
          <AttachmentDownload id={id}>{children}</AttachmentDownload>
        ) : (
          <a
            href={href}
            target={href?.startsWith('/session') ? undefined : '_blank'}
            rel="noopener noreferrer"
          >
            {children}
          </a>
        );
      }
    }),
    [sourceListCards, remote, downloadFile]
  );
  return (
    <div className="sess-message-markdown">
      <ReactMarkdown
        urlTransform={(url, key) => {
          if (key === 'href' && deliveredFileIds?.length && /^https?:\/\//i.test(url)) {
            const parsed = URL.parse(url);
            if (parsed && !parsed.username && !parsed.password && !parsed.hash) {
              const id = attachmentLinkId(parsed.pathname + parsed.search);
              if (id && deliveredFileIds.includes(id)) return attachmentDownloadUrl(id);
            }
          }
          return defaultUrlTransform(url);
        }}
        remarkPlugins={
          memberReport && !streaming
            ? [remarkGfm, remarkLineBreakTags, remarkMemberTables]
            : [remarkGfm, remarkLineBreakTags]
        }
        skipHtml
        components={components}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
