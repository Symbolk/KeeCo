import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from '@docusaurus/router';
import useBaseUrl from '@docusaurus/useBaseUrl';
import { usePluginData } from '@docusaurus/useGlobalData';
import { createPortal } from 'react-dom';
import { modelDocumentationData } from './modelDocumentationClient';
import { toModelDocumentationSearchDocuments } from './modelDocumentationData';

const SEARCH_RESULT_LIMIT = 8;
const PRODUCT_JUMP_SELECTOR = [
  'a.docs-product-jump',
  'a[href^="/maas"]',
  'a[href^="/aaas"]',
  'a[href^="/market"]',
  'a[href^="/profile"]',
  'a[href^="/agent"]',
  'a[href^="/plugins"]',
  'a[href^="/skills"]',
  'a[href^="/memory"]',
  'a[href^="/center"]',
  'a[href^="/admin"]',
  'a[href^="/tenant"]'
].join(', ');

export default function DocsExperience() {
  const { documents = [] } = usePluginData('tongming-local-search');
  const location = useLocation();
  const baseUrl = useBaseUrl('/');
  const currentDocument = useMemo(
    () => findCurrentDocument(documents, location.pathname, baseUrl),
    [baseUrl, documents, location.pathname]
  );

  return (
    <>
      <ProductRouteAction document={currentDocument} routeKey={location.pathname} />
      <ProductJumpLinks routeKey={location.pathname} />
    </>
  );
}

export function DocsSearch() {
  const { documents = [] } = usePluginData('tongming-local-search');
  const baseUrl = useBaseUrl('/');
  const inputRef = useRef(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [modelDocuments, setModelDocuments] = useState([]);

  useEffect(() => {
    let active = true;
    modelDocumentationData
      .list()
      .then((models) => {
        if (active) setModelDocuments(toModelDocumentationSearchDocuments(models));
      })
      .catch(() => {
        if (active) setModelDocuments([]);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleShortcut = (event) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      inputRef.current?.focus();
      setOpen(true);
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  const searchableDocuments = useMemo(
    () => [...documents, ...modelDocuments],
    [documents, modelDocuments]
  );
  const results = useMemo(
    () => searchDocuments(searchableDocuments, query),
    [query, searchableDocuments]
  );
  const showResults = open && query.trim().length > 0;

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const openResult = (result) => {
    window.location.assign(documentationHref(baseUrl, result.path));
  };

  const handleKeyDown = (event) => {
    if (!showResults || results.length === 0) {
      if (event.key === 'Escape') {
        setOpen(false);
        inputRef.current?.blur();
      }
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % results.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + results.length) % results.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      openResult(results[activeIndex]);
    } else if (event.key === 'Escape') {
      setOpen(false);
      inputRef.current?.blur();
    }
  };

  return (
    <div
      className="docs-global-search"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <span className="docs-global-search-icon" aria-hidden="true">
        ⌕
      </span>
      <input
        ref={inputRef}
        type="search"
        role="combobox"
        aria-label="搜索全部文档"
        aria-autocomplete="list"
        aria-expanded={showResults}
        aria-controls="docs-global-search-results"
        aria-activedescendant={
          showResults && results.length > 0 ? `docs-global-search-result-${activeIndex}` : undefined
        }
        placeholder="搜索全部文档…"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={handleKeyDown}
      />
      <kbd>⌘ K</kbd>
      {showResults ? (
        <div id="docs-global-search-results" className="docs-global-search-results" role="listbox">
          {results.length > 0 ? (
            results.map((result, index) => (
              <a
                id={`docs-global-search-result-${index}`}
                key={result.id}
                href={documentationHref(baseUrl, result.path)}
                role="option"
                aria-selected={index === activeIndex}
                className={index === activeIndex ? 'is-active' : undefined}
                onMouseEnter={() => setActiveIndex(index)}
              >
                <span>{result.section}</span>
                <strong>{result.title}</strong>
                {result.summary ? <small>{result.summary}</small> : null}
              </a>
            ))
          ) : (
            <p>没有找到匹配的文档</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ProductRouteAction({ document: currentDocument, routeKey }) {
  const [portalNode, setPortalNode] = useState(null);
  const primaryPath = resolveProductPath(currentDocument?.productRoute);
  const primaryTarget = resolveProductTarget(primaryPath);
  const secondaryActions = (currentDocument?.productActions || [])
    .map((action) => {
      const productPath = resolveProductPath(action.route);
      return {
        ...action,
        path: productPath,
        href: resolveProductTarget(productPath)
      };
    })
    .filter((action) => action.href);
  const shouldMount = Boolean(currentDocument?.productRoute || secondaryActions.length);

  useEffect(() => {
    if (!shouldMount) {
      setPortalNode(null);
      return undefined;
    }

    const heading = window.document.querySelector('.theme-doc-markdown h1');
    if (!heading) return undefined;
    const node = window.document.createElement('div');
    node.className = 'docs-product-action-mount';
    (heading.closest('header') || heading).insertAdjacentElement('afterend', node);
    setPortalNode(node);
    return () => node.remove();
  }, [currentDocument?.id, currentDocument?.productRoute, routeKey, shouldMount]);

  if (!portalNode || !currentDocument) return null;

  const hasPrimary = Boolean(primaryTarget && primaryPath);
  const hasActions = hasPrimary || secondaryActions.length > 0;

  return createPortal(
    <div className="docs-product-action">
      <div>
        <span>对应产品入口</span>
        <strong>
          {currentDocument.section} · {currentDocument.label}
        </strong>
      </div>
      {hasActions ? (
        <div className="docs-product-action-links">
          {hasPrimary ? (
            <a href={primaryTarget} data-product-path={primaryPath}>
              打开对应功能 <span aria-hidden="true">↗</span>
            </a>
          ) : null}
          {secondaryActions.map((action) => (
            <a
              key={`${action.label}:${action.route}`}
              href={action.href}
              data-product-path={action.path}
            >
              {action.label} <span aria-hidden="true">↗</span>
            </a>
          ))}
        </div>
      ) : (
        <span className="docs-product-action-unavailable">
          请从对应产品页面进入以携带必要上下文
        </span>
      )}
    </div>,
    portalNode
  );
}

function ProductJumpLinks({ routeKey }) {
  useEffect(() => {
    const enhanceLinks = () => {
      const markdown = window.document.querySelector('.theme-doc-markdown');
      if (!markdown) return;
      for (const link of markdown.querySelectorAll(PRODUCT_JUMP_SELECTOR)) {
        const productPath = resolveProductPath(
          link.getAttribute('data-product-path') || link.getAttribute('href')
        );
        const target = resolveProductTarget(productPath);
        if (!productPath || !target) continue;
        link.classList.add('docs-product-jump');
        link.setAttribute('data-product-path', productPath);
        link.setAttribute('href', target);
      }
    };

    enhanceLinks();
    const observer = new MutationObserver(enhanceLinks);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [routeKey]);

  return null;
}

export function searchDocuments(documents, rawQuery) {
  const query = normalizeSearchText(rawQuery);
  if (!query) return [];
  const terms = queryTerms(query);

  return documents
    .map((item) => {
      const title = normalizeSearchText(`${item.title} ${item.label}`);
      const headings = normalizeSearchText((item.headings || []).join(' '));
      const haystack = normalizeSearchText(`${item.section} ${item.summary} ${item.text}`);
      if (
        !terms.every(
          (term) => title.includes(term) || headings.includes(term) || haystack.includes(term)
        )
      ) {
        return null;
      }
      const score = terms.reduce(
        (total, term) =>
          total +
          (title === term ? 120 : 0) +
          (title.startsWith(term) ? 70 : 0) +
          (title.includes(term) ? 40 : 0) +
          (headings.includes(term) ? 20 : 0) +
          (haystack.includes(term) ? 5 : 0),
        0
      );
      return { ...item, score };
    })
    .filter(Boolean)
    .sort(
      (left, right) => right.score - left.score || left.title.localeCompare(right.title, 'zh-CN')
    )
    .slice(0, SEARCH_RESULT_LIMIT);
}

function queryTerms(query) {
  return query.split(/\s+/).flatMap((term) => {
    const characters = [...term];
    if (!/^[\p{Script=Han}]+$/u.test(term) || characters.length < 4) return [term];
    const chunks = [];
    for (let index = 0; index < characters.length; index += 2) {
      chunks.push(characters.slice(index, index + 2).join(''));
    }
    return chunks.filter(Boolean);
  });
}

function normalizeSearchText(value = '') {
  return value
    .toLocaleLowerCase('zh-CN')
    .replace(/[_/\\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function documentationHref(baseUrl, path) {
  const root = baseUrl.replace(/\/$/, '');
  const relativePath = String(path || '/').startsWith('/') ? String(path || '/') : `/${path}`;
  return `${root}${relativePath}`;
}

function findCurrentDocument(documents, pathname, baseUrl) {
  const normalizedBase = baseUrl.replace(/\/$/, '');
  const relativePath = pathname.startsWith(normalizedBase)
    ? pathname.slice(normalizedBase.length) || '/'
    : pathname;
  const normalizedPath = relativePath.replace(/\/$/, '') || '/';
  return documents.find((item) => (item.path.replace(/\/$/, '') || '/') === normalizedPath);
}

function resolveProductPath(route) {
  if (!route || typeof window === 'undefined') return null;
  let normalized = String(route)
    .replace(/^pathname:\/\//, '')
    .trim();
  if (normalized.startsWith(window.location.origin)) {
    normalized = normalized.slice(window.location.origin.length) || '/';
  }
  if (!normalized.startsWith('/') || normalized.startsWith('//')) return null;
  if (normalized.includes(':tenantId')) {
    const tenantId = new URLSearchParams(window.location.search).get('tid')?.trim();
    if (!tenantId) return null;
    normalized = normalized.replaceAll(':tenantId', tenantId);
  }
  return normalized;
}

function resolveProductTarget(route) {
  const path = resolveProductPath(route);
  return path ? `${window.location.origin}${path}` : null;
}
