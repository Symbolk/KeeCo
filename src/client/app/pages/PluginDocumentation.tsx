import { useState } from 'react';
import { ResourceDocument } from '../../shared/ui/resourceDocument/ResourceDocument';
import type { PluginDocumentationFile } from '@keeco/contracts';
import './PluginDocumentation.css';

/** Resolve only declared Markdown files. An unknown relative path must never
 * become an app route or a request to the server's filesystem. */
export function resolvePluginDocument(
  from: string,
  href: string,
  files: PluginDocumentationFile[]
) {
  if (!href || /^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(href)) return undefined;
  let path: string;
  try {
    path = decodeURIComponent(href.split(/[?#]/)[0]!);
  } catch {
    return undefined;
  }
  const parts = from.split('/').slice(0, -1);
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return undefined;
      parts.pop();
    } else parts.push(part);
  }
  return files.find((file) => file.path === parts.join('/'));
}

export function PluginDocumentation({
  files,
  markdown,
  documentTitle
}: {
  files: PluginDocumentationFile[];
  markdown?: string;
  documentTitle?: string;
}) {
  const [selected, setSelected] = useState('README.md');
  const current = files.find((file) => file.path === selected) ?? files[0];
  const content = current?.content ?? markdown ?? '';
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  const markdownBody = frontmatter ? content.slice(frontmatter[0].length) : content;
  return (
    <section className="plugin-documentation" aria-label="插件文档">
      {files.length > 0 && (
        <label className="plugin-documentation-select">
          <span>文档文件</span>
          <select value={current?.path} onChange={(event) => setSelected(event.target.value)}>
            {files.map((file) => (
              <option key={file.path} value={file.path}>
                {file.title} · {file.path}
              </option>
            ))}
          </select>
        </label>
      )}
      {files.length > 0 && (
        <nav aria-label="文档文件" className="plugin-documentation-files">
          {files.map((file) => (
            <button
              key={file.path}
              type="button"
              aria-current={current?.path === file.path ? 'page' : undefined}
              onClick={() => setSelected(file.path)}
            >
              <span>{file.title}</span>
              <small>{file.path}</small>
            </button>
          ))}
        </nav>
      )}
      <article className="plugin-documentation-content" aria-label={current?.title ?? '插件说明'}>
        {frontmatter && (
          <details>
            <summary>技能元数据</summary>
            <pre>
              <code>{frontmatter[1]}</code>
            </pre>
          </details>
        )}
        {current?.path.endsWith('.json') ? (
          <pre>
            <code>{content}</code>
          </pre>
        ) : (
          <ResourceDocument
            markdown={markdownBody}
            documentTitle={documentTitle}
            components={{
              a({ href, children }) {
                const target =
                  current && href ? resolvePluginDocument(current.path, href, files) : undefined;
                if (target)
                  return (
                    <button
                      className="plugin-documentation-link"
                      type="button"
                      onClick={() => setSelected(target.path)}
                    >
                      {children}
                    </button>
                  );
                if (href && /^(https?:|mailto:)/i.test(href))
                  return (
                    <a href={href} target="_blank" rel="noopener noreferrer">
                      {children}
                    </a>
                  );
                if (href?.startsWith('#')) return <a href={href}>{children}</a>;
                return <span>{children}</span>;
              },
              img({ alt }) {
                return <span>{alt ?? '文档图片'}</span>;
              }
            }}
          />
        )}
      </article>
      {current && (
        <p className="plugin-documentation-source">
          文档来自当前平台随包提供的 {current.path}，历史任务仍使用各自固定的插件版本。
        </p>
      )}
    </section>
  );
}
