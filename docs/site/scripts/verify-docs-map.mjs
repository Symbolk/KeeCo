import { createRequire } from 'node:module';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { homeDocId, sections, collectSectionDocs, createGlobalSidebar } = require('../docs-map.js');
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '../../..');
const docsRoot = path.join(projectRoot, 'docs/site/content');
const adminNavigationPath = path.join(projectRoot, 'src/client/admin/navigation.tsx');
const adminRoutesPath = path.join(projectRoot, 'src/client/admin/routes.tsx');
const appRoutesPath = path.join(projectRoot, 'src/client/app/routes.tsx');
const appLayoutPath = path.join(projectRoot, 'src/client/app/shells/AppLayout.tsx');

const [adminNavigation, adminRoutes, appRoutes, appLayout] = await Promise.all([
  readFile(adminNavigationPath, 'utf8'),
  readFile(adminRoutesPath, 'utf8'),
  readFile(appRoutesPath, 'utf8'),
  readFile(appLayoutPath, 'utf8')
]);

const centerNavigation = sliceBetween(
  adminNavigation,
  'export function buildCenterNavigation',
  'export function buildTenantNavigation'
);
const tenantNavigation = sliceBetween(
  adminNavigation,
  'export function buildTenantNavigation',
  'export function resolveAdminActiveKey'
);
const allDocs = [
  { id: homeDocId, label: '通明湖文档中心' },
  ...sections.flatMap(collectSectionDocs)
];
const errors = [];
const seenDocIds = new Set();
const seenRoutes = new Map();

if (sections.length !== 3) {
  errors.push(`Expected 3 documentation sections, received ${sections.length}`);
}

for (const section of sections) {
  if (!section.groups.some((group) => group.key === 'changelog' && group.link)) {
    errors.push(`${section.key} is missing a changelog section`);
  }
}

const globalSidebar = createGlobalSidebar();
if (globalSidebar.length !== sections.length + 1 || globalSidebar[0]?.id !== homeDocId) {
  errors.push('Global sidebar must contain the documentation home and every content section');
}

verifyNavigationCoverage('center', centerNavigation, 'platform', errors);
verifyNavigationCoverage('tenant', tenantNavigation, 'admin', errors);
verifyAppNavigationCoverage(appLayout, errors);

for (const item of allDocs) {
  if (seenDocIds.has(item.id)) {
    errors.push(`Duplicate document id: ${item.id}`);
  }
  seenDocIds.add(item.id);

  const markdownPath = path.join(docsRoot, `${item.id}.md`);
  try {
    await access(markdownPath);
  } catch {
    errors.push(`Missing document for ${item.id}: ${path.relative(projectRoot, markdownPath)}`);
  }

  for (const route of item.routes ?? []) {
    const previous = seenRoutes.get(route);
    if (previous && previous !== item.id) {
      errors.push(`Product route ${route} is mapped by both ${previous} and ${item.id}`);
    }
    seenRoutes.set(route, item.id);
  }

  verifyRouteSource(item, errors);
}

if (errors.length > 0) {
  console.error('Documentation map verification failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exitCode = 1;
} else {
  console.log(
    `Verified one global sidebar, ${sections.length} content sections, ${allDocs.length} documents, and ${seenRoutes.size} product routes.`
  );
}

function verifyRouteSource(item, result) {
  if (!item.source) return;

  if (item.source === 'center') {
    requireText(centerNavigation, `key: '${item.navigationKey}'`, item, result);
    requireText(centerNavigation, `to: '${item.routes[0]}'`, item, result);
    return;
  }

  if (item.source === 'tenant') {
    requireText(tenantNavigation, `key: '${item.navigationKey}'`, item, result);
    const route = new URL(item.routes[0], 'https://docs.invalid');
    const suffix = route.pathname.replace(/^\/tenant/, '');
    const routeNeedle = suffix ? `to: path('${suffix.replace(/^\//, '')}'` : 'to: path()';
    requireText(tenantNavigation, routeNeedle, item, result);
    return;
  }

  const source = item.source === 'admin-routes' ? adminRoutes : appRoutes;
  for (const route of item.sourceRoutes ?? item.routes ?? []) {
    const relativeRoute = item.source === 'admin-routes' ? route : route;
    requireText(source, `path: '${relativeRoute}'`, item, result);
  }
}

function requireText(source, needle, item, result) {
  if (!source.includes(needle)) {
    result.push(`${item.id} expects source entry ${needle}`);
  }
}

function verifyNavigationCoverage(source, navigationSource, sectionKey, result) {
  const sourceKeys = new Set(
    [...navigationSource.matchAll(/\bkey:\s*'([^']+)'/g)].map((match) => match[1])
  );
  const section = sections.find((entry) => entry.key === sectionKey);
  if (!section) {
    result.push(`Missing documentation section: ${sectionKey}`);
    return;
  }
  const mappedKeys = new Set(
    collectSectionDocs(section)
      .filter((item) => item.source === source)
      .map((item) => item.navigationKey)
  );

  compareSets(`${sectionKey} navigation`, sourceKeys, mappedKeys, result);
}

function verifyAppNavigationCoverage(layoutSource, result) {
  const primaryNavigation = sliceBetween(
    layoutSource,
    'const headerNavCatalog',
    'export const sandboxMenuVerticalPositionStorageKey'
  );
  const sourceRoutes = new Set(
    extractSingleQuotedValues(primaryNavigation, 'to').filter((route) => !route.startsWith('/docs'))
  );
  const appSection = sections.find((entry) => entry.key === 'app');
  if (!appSection) {
    result.push('Missing documentation section: app');
    return;
  }
  const mappedRoutes = new Set(collectSectionDocs(appSection).flatMap((item) => item.routes ?? []));

  for (const route of sourceRoutes) {
    if (!mappedRoutes.has(route)) {
      result.push(`app navigation route ${route} has no mapped document`);
    }
  }
}

function extractSingleQuotedValues(source, property) {
  const expression = new RegExp(`\\b${property}:\\s*'([^']+)'`, 'g');
  return [...source.matchAll(expression)].map((match) => match[1]);
}

function compareSets(label, expected, actual, result) {
  for (const value of expected) {
    if (!actual.has(value)) result.push(`${label} item ${value} has no mapped document`);
  }
  for (const value of actual) {
    if (!expected.has(value)) result.push(`${label} maps unknown item ${value}`);
  }
}

function sliceBetween(source, start, end) {
  const startIndex = source.indexOf(start);
  const endIndex = source.indexOf(end, startIndex + start.length);
  if (startIndex < 0 || endIndex < 0) {
    throw new Error(`Unable to locate source range: ${start} -> ${end}`);
  }
  return source.slice(startIndex, endIndex);
}
