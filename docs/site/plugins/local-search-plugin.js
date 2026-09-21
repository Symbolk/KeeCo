const fs = require('node:fs');
const path = require('node:path');
const { homeDocId, sections, collectSectionDocs } = require('../docs-map');

const DOCS_ROOT = path.resolve(__dirname, '../../../docs');

module.exports = function localSearchPlugin() {
  return {
    name: 'tongming-local-search',
    async loadContent() {
      const sectionByDocId = new Map();
      for (const section of sections) {
        for (const item of collectSectionDocs(section)) {
          sectionByDocId.set(item.id, { key: section.key, label: section.label });
        }
      }

      const documents = [
        { id: homeDocId, label: '通明湖文档中心' },
        ...sections.flatMap(collectSectionDocs)
      ];

      return documents.map((item) => {
        const source = fs.readFileSync(path.join(DOCS_ROOT, `${item.id}.md`), 'utf8');
        const frontMatter = readFrontMatter(source);
        const body = removeFrontMatter(source);
        const title = frontMatter.title || body.match(/^#\s+(.+)$/m)?.[1] || item.label;
        const headings = [...body.matchAll(/^#{2,3}\s+(.+)$/gm)].map((match) => match[1]);
        const text = markdownToSearchText(body);
        const hideProductAction = item.hideProductAction === true;

        const section = sectionByDocId.get(item.id);
        return {
          id: item.id,
          title,
          label: item.label || title,
          sectionKey: section?.key || null,
          section: section?.label || '文档中心',
          path: resolveDocumentPath(item.id, frontMatter.slug),
          productRoute: hideProductAction
            ? null
            : item.productRoute || chooseProductRoute(item.routes),
          productActions: hideProductAction ? [] : item.productActions || [],
          headings,
          summary: frontMatter.description || firstSummary(body),
          text
        };
      });
    },
    async contentLoaded({ content, actions }) {
      actions.setGlobalData({ documents: content });
    }
  };
};

function readFrontMatter(source) {
  if (!source.startsWith('---')) return {};
  const end = source.indexOf('\n---', 3);
  if (end < 0) return {};

  return Object.fromEntries(
    source
      .slice(3, end)
      .split('\n')
      .map((line) => line.match(/^([\w-]+):\s*(.+)$/))
      .filter(Boolean)
      .map((match) => [match[1], match[2].replace(/^['"]|['"]$/g, '').trim()])
  );
}

function removeFrontMatter(source) {
  if (!source.startsWith('---')) return source;
  const end = source.indexOf('\n---', 3);
  return end < 0 ? source : source.slice(end + 4).trimStart();
}

function resolveDocumentPath(id, slug) {
  if (slug?.startsWith('/')) return slug;
  if (id === homeDocId) return '/';
  return `/${id.replace(/\/index$/, '')}`;
}

function chooseProductRoute(routes = []) {
  const candidates = routes.filter((route) => !route.includes('*') && !route.includes(':section'));
  return candidates.find((route) => route !== '/') || candidates[0] || null;
}

function firstSummary(body) {
  return (
    body
      .split('\n\n')
      .map((part) => part.trim())
      .find(
        (part) => part && !part.startsWith('#') && !part.startsWith('|') && !part.startsWith('<')
      ) || ''
  )
    .replace(/[*_`[\]]/g, '')
    .slice(0, 180);
}

function markdownToSearchText(body) {
  return body
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```\w*/g, ' '))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*_`|~-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 12000);
}
