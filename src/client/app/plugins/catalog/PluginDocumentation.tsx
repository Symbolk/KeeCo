import { ArrowUpRight, ChevronRight, FileText } from 'lucide-react';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { localizedAssetField } from '@keeco/contracts';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

import { ResourceDocument } from '@keeco/components/advanced/resourceDocument/ResourceDocument';
import { ResourceFileBrowser } from '@keeco/components/advanced/resourceDocument/ResourceFileBrowser';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import type { PluginDocumentationFile } from '@keeco/contracts';
import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { omitPluginImplementationSections, pluginUsageFiles } from './pluginUsageDocumentation';
import './PluginDocumentation.css';

const usagePlugins = [omitPluginImplementationSections];

const ResourceFrontmatter = lazy(
  () => import('@keeco/components/advanced/resourceDocument/ResourceFrontmatter')
);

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
  files: providedFiles,
  markdown,
  documentTitle,
  initialPath = 'README.md',
  presentation = 'files',
  resourceKind = 'plugin'
}: {
  files: PluginDocumentationFile[];
  markdown?: string;
  documentTitle?: string;
  initialPath?: string;
  presentation?: 'files' | 'reading';
  resourceKind?: 'plugin' | 'skill';
}) {
  const { i18n } = useTranslation();
  const usageGuide = presentation === 'reading' && resourceKind === 'plugin';
  const label = interfaceCopy(resourceKind === 'skill' ? '技能说明' : '插件说明');
  const files = usageGuide ? pluginUsageFiles(providedFiles) : providedFiles;
  const locale = i18n.language.startsWith('en') ? 'en' : 'zh';
  const [selected, setSelected] = useState(initialPath);
  const article = useRef<HTMLElement>(null);
  const changingDocument = useRef(false);
  function openDocument(path: string) {
    changingDocument.current = path !== selected;
    setSelected(path);
  }
  useLayoutEffect(() => {
    if (!changingDocument.current || presentation !== 'reading') return;
    changingDocument.current = false;
    article.current?.scrollIntoView?.({ block: 'start' });
    article.current?.focus({ preventScroll: true });
  }, [selected, presentation]);
  const requested = files.find((file) => file.path === selected);
  const logicalPath =
    requested?.documentPath ?? requested?.path ?? files[0]?.documentPath ?? files[0]?.path;
  const localized = files.find(
    (file) => (file.documentPath ?? file.path) === logicalPath && file.language === locale
  );
  const current = localized ?? requested ?? files[0];
  const content = current?.content ?? markdown ?? '';
  const frontmatter = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  const markdownBody = frontmatter ? content.slice(frontmatter[0].length) : content;
  const body = (
    <>
      <article
        ref={article}
        tabIndex={-1}
        className="plugin-documentation-content"
        aria-label={localizedAssetField(current, 'title', i18n.language) || label}
      >
        {frontmatter && presentation === 'files' && (
          <Suspense
            fallback={
              <p className="plugin-documentation-source">{interfaceCopy('正在读取技能信息…')}</p>
            }
          >
            <ResourceFrontmatter key={current?.path ?? content} source={frontmatter[1] ?? ''} />
          </Suspense>
        )}
        {current?.path.endsWith('.json') ? (
          <pre>
            <code>{content}</code>
          </pre>
        ) : (
          <ResourceDocument
            className={presentation === 'reading' ? 'plugin-documentation-prose' : undefined}
            markdown={markdownBody}
            remarkPlugins={usageGuide ? usagePlugins : undefined}
            documentTitle={documentTitle}
            components={{
              a({ href, children }) {
                const target =
                  current && href ? resolvePluginDocument(current.path, href, files) : undefined;
                if (target)
                  return (
                    <ControlButton
                      className="plugin-documentation-link"
                      icon={<ArrowUpRight size={14} aria-hidden />}
                      variant="outlined"
                      htmlType="button"
                      onClick={() => openDocument(target.path)}
                    >
                      {children}
                    </ControlButton>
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
                return <span>{alt ?? interfaceCopy('文档图片')}</span>;
              }
            }}
          />
        )}
      </article>
      {current && presentation !== 'reading' && (
        <p className="plugin-documentation-source">
          {interfaceCopy('文档来自当前平台随包提供的')}
          {current.path}
          {interfaceCopy('，历史任务仍使用各自固定的插件版本。')}
        </p>
      )}
    </>
  );
  if (presentation === 'reading') {
    const documents = files.filter((file) => {
      const logical = file.documentPath ?? file.path;
      const matching = files.find(
        (candidate) =>
          (candidate.documentPath ?? candidate.path) === logical && candidate.language === locale
      );
      return matching
        ? file === matching
        : file ===
            files.find((candidate) => (candidate.documentPath ?? candidate.path) === logical);
    });
    return (
      <section
        className="plugin-documentation"
        aria-label={resourceKind === 'plugin' ? interfaceCopy('插件文档') : undefined}
      >
        {body}
        {documents.length > 1 && (
          <Disclosure className="plugin-documentation-related">
            <Disclosure.Summary>
              <FileText size={16} aria-hidden />
              {interfaceCopy('相关文档')}
            </Disclosure.Summary>
            <ul>
              {documents.map((file) => {
                const selected = file.path === current?.path;
                return (
                  <li key={file.path}>
                    <ControlButton
                      className="plugin-documentation-file"
                      htmlType="button"
                      aria-current={selected ? 'page' : undefined}
                      color={selected ? 'primary' : 'default'}
                      variant={selected ? 'filled' : 'outlined'}
                      onClick={() => openDocument(file.path)}
                    >
                      <FileText size={16} aria-hidden />
                      <span>
                        {localizedAssetField(file, 'title', i18n.language) ||
                          interfaceCopy('插件说明')}
                      </span>
                      <ChevronRight size={16} aria-hidden />
                    </ControlButton>
                  </li>
                );
              })}
            </ul>
          </Disclosure>
        )}
      </section>
    );
  }
  return (
    <section className="plugin-documentation" aria-label={interfaceCopy('插件文档')}>
      {files.length ? (
        <ResourceFileBrowser
          files={files
            .filter((file) => {
              const logical = file.documentPath ?? file.path;
              const matching = files.find(
                (candidate) =>
                  (candidate.documentPath ?? candidate.path) === logical &&
                  candidate.language === locale
              );
              return matching
                ? file === matching
                : file ===
                    files.find(
                      (candidate) => (candidate.documentPath ?? candidate.path) === logical
                    );
            })
            .map((file) => ({
              ...file,
              title: localizedAssetField(file, 'title', i18n.language)
            }))}
          selectedPath={current?.path}
          onSelect={setSelected}
        >
          {body}
        </ResourceFileBrowser>
      ) : (
        body
      )}
    </section>
  );
}
