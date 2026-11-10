import React, { useEffect, useState } from 'react';
import { useLocation } from '@docusaurus/router';
import { ProductSurfaceNavigation } from '@keeco/components/advanced/ProductSurfaceNavigation';
import {
  defaultAppearanceFontId,
  defaultAppearanceFontSizeLevel,
  normalizeAppearanceFontId,
  normalizeAppearanceFontSizeLevel,
  resolveAppearanceFontSizePx,
  resolveAppearanceFontStack
} from '@keeco/shared/appearanceTypography';
import { coerceThemePackageId, deriveSemanticScale, getThemeHalf } from '@keeco/shared/theme-core';
import DocsExperience, { DocsSearch } from '../components/DocsExperience';

const PLATFORM_ORIGIN_TOKEN = '{{PLATFORM_ORIGIN}}';
const GLOBAL_THEME_STORAGE_KEY = 'tlaic.app.themeMode';
const GLOBAL_THEME_PACKAGE_STORAGE_KEY = 'tlaic.app.themePackageId';
const GLOBAL_FONT_STORAGE_KEY = 'tlaic.app.fontId';
const GLOBAL_FONT_SIZE_STORAGE_KEY = 'tlaic.app.fontSize';
const GLOBAL_LANGUAGE_STORAGE_KEY = 'tlaic.language';

function replacePlatformOrigin(root, platformOrigin) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const textNodes = [];

  while (walker.nextNode()) {
    if (walker.currentNode.nodeValue?.includes(PLATFORM_ORIGIN_TOKEN)) {
      textNodes.push(walker.currentNode);
    }
  }

  for (const textNode of textNodes) {
    textNode.nodeValue = textNode.nodeValue.split(PLATFORM_ORIGIN_TOKEN).join(platformOrigin);
  }
}

export default function Root({ children }) {
  const location = useLocation();
  const [locale, setLocale] = useState('zh-CN');

  useEffect(() => {
    let resolvedTheme = 'light';
    const stored = readLocalStorage(GLOBAL_THEME_STORAGE_KEY);
    if (stored === 'dark' || stored === 'light') {
      resolvedTheme = stored;
    } else if (stored === 'system') {
      resolvedTheme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    applyGlobalAppearance(resolvedTheme);
    const storedLocale = readLocalStorage(GLOBAL_LANGUAGE_STORAGE_KEY) || 'zh-CN';
    setLocale(storedLocale);
    document.documentElement.lang = storedLocale;
  }, []);

  useEffect(() => {
    const updateOrigin = () => replacePlatformOrigin(document.body, window.location.origin);
    updateOrigin();
    // Route content can mount after the root effect during client navigation.
    const observer = new MutationObserver(updateOrigin);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    for (const table of document.querySelectorAll('.theme-doc-markdown > table')) {
      table.tabIndex = 0;
      table.setAttribute('aria-label', '数据表格，可横向滚动查看完整内容');
    }
    return () => observer.disconnect();
  }, [location.pathname]);

  return (
    <>
      {location.pathname.replace(/\/$/, '').endsWith('/settings') ? null : (
        <header className="docs-global-header">
          <a className="docs-global-brand" href="/">
            <img src="/keeco.png" alt="" aria-hidden="true" />
            <strong>KeeCo</strong>
            <span>文档中心</span>
          </a>
          <DocsSearch />
          <ProductSurfaceNavigation current="docs" locale={locale} docsHref="/docs/" />
        </header>
      )}
      <DocsExperience />
      {children}
    </>
  );
}

function applyGlobalAppearance(resolvedTheme) {
  const root = document.documentElement;
  root.dataset.theme = resolvedTheme;
  const packageId = coerceThemePackageId(
    readLocalStorage(GLOBAL_THEME_PACKAGE_STORAGE_KEY),
    resolvedTheme
  );
  const half = getThemeHalf(packageId, resolvedTheme);
  const primary = deriveSemanticScale(half.semanticBases.primary, resolvedTheme, half.surfaces);
  const fontId =
    normalizeAppearanceFontId(readLocalStorage(GLOBAL_FONT_STORAGE_KEY)) || defaultAppearanceFontId;
  const fontSize =
    normalizeAppearanceFontSizeLevel(readLocalStorage(GLOBAL_FONT_SIZE_STORAGE_KEY)) ||
    defaultAppearanceFontSizeLevel;
  const fontFamily = resolveAppearanceFontStack(fontId);
  const fontSizePx = resolveAppearanceFontSizePx(fontSize);

  root.style.setProperty('--ifm-color-primary', primary.base);
  root.style.setProperty('--ifm-color-primary-dark', primary.active);
  root.style.setProperty('--ifm-color-primary-light', primary.hover);
  root.style.setProperty('--ifm-heading-color', half.surfaces.textHeading);
  root.style.setProperty('--ifm-font-color-base', half.surfaces.textBody);
  root.style.setProperty('--ifm-background-color', half.surfaces.bgContainer);
  root.style.setProperty('--docs-border-color', half.surfaces.border);
  root.style.setProperty('--docs-muted-color', half.surfaces.textSecondary);
  root.style.setProperty('--docs-sidebar-active', primary.soft);
  root.style.setProperty('--keeco-font-family', fontFamily);
  root.style.setProperty('--ifm-font-family-base', fontFamily);
  root.style.setProperty('--keeco-font-size', `${fontSizePx}px`);
  root.style.fontSize = `${fontSizePx}px`;
}

function readLocalStorage(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
