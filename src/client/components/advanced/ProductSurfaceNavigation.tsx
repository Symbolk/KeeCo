import { useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { readHostBridge } from '@keeco/shared/host/hostBridge';
import './ProductSurfaceNavigation.css';

export type ProductSurfaceNavigationKey =
  'app' | 'profile' | 'admin' | 'platform' | 'docs' | 'settings';

interface ProductSurfaceDefinition {
  key: ProductSurfaceNavigationKey;
  href: string;
}

const productSurfaceDefinitions: ProductSurfaceDefinition[] = [
  { key: 'app', href: '/' },
  { key: 'profile', href: '/profile' },
  { key: 'admin', href: '/console' },
  { key: 'platform', href: '/platform' },
  { key: 'docs', href: '/docs/' },
  { key: 'settings', href: '/settings?section=appearance' }
];

const navigationCopy: Record<
  string,
  { ariaLabel: string; labels: Record<ProductSurfaceNavigationKey, string> }
> = {
  'zh-CN': {
    ariaLabel: '网站功能导航',
    labels: {
      app: '桌面',
      profile: '个人中心',
      admin: '控制台',
      platform: '平台管理',
      docs: '文档中心',
      settings: '系统设置'
    }
  },
  'zh-TW': {
    ariaLabel: '網站功能導覽',
    labels: {
      app: '使用者首頁',
      profile: '個人中心',
      admin: '控制台',
      platform: '平台管理',
      docs: '文件中心',
      settings: '設定'
    }
  },
  'en-US': {
    ariaLabel: 'Website navigation',
    labels: {
      app: 'Home',
      profile: 'Profile',
      admin: 'Console',
      platform: 'Platform',
      docs: 'Documentation',
      settings: 'Settings'
    }
  },
  'ja-JP': {
    ariaLabel: 'サイトナビゲーション',
    labels: {
      app: 'ホーム',
      profile: '個人センター',
      admin: 'コンソール',
      platform: 'プラットフォーム管理',
      docs: 'ドキュメント',
      settings: '設定'
    }
  },
  'ko-KR': {
    ariaLabel: '사이트 탐색',
    labels: {
      app: '홈',
      profile: '개인 센터',
      admin: '콘솔',
      platform: '플랫폼 관리',
      docs: '문서 센터',
      settings: '설정'
    }
  }
};

export interface ProductSurfaceNavigationProps {
  current: ProductSurfaceNavigationKey;
  locale?: string;
  showAdmin?: boolean;
  showPlatform?: boolean;
  docsHref?: string;
  className?: string;
}

export function ProductSurfaceNavigation({
  current,
  locale,
  showAdmin = true,
  showPlatform = true,
  docsHref,
  className = ''
}: ProductSurfaceNavigationProps) {
  const interfaceLanguage = useInterfaceLanguage();
  const copy = resolveNavigationCopy(locale ?? interfaceLanguage);
  const desktop = Boolean(readHostBridge());
  const surfaces = productSurfaceDefinitions.filter(
    (surface) =>
      (surface.key !== 'admin' || (showAdmin && !desktop)) &&
      (surface.key !== 'platform' || (showPlatform && !desktop))
  );

  return (
    <nav
      className={`product-surface-navigation${className ? ` ${className}` : ''}`}
      aria-label={copy.ariaLabel}
    >
      {surfaces.map((surface) => {
        const active = surface.key === current;
        return (
          <a
            key={surface.key}
            href={surface.key === 'docs' && docsHref ? docsHref : surface.href}
            className={`product-surface-navigation-link${active ? ' is-active' : ''}`}
            aria-current={active ? 'page' : undefined}
          >
            {copy.labels[surface.key]}
          </a>
        );
      })}
    </nav>
  );
}

function resolveNavigationCopy(locale: string) {
  if (navigationCopy[locale]) return navigationCopy[locale];
  const language = locale.toLowerCase();
  if (language.startsWith('zh-tw') || language.startsWith('zh-hk')) return navigationCopy['zh-TW'];
  if (language.startsWith('en')) return navigationCopy['en-US'];
  if (language.startsWith('ja')) return navigationCopy['ja-JP'];
  if (language.startsWith('ko')) return navigationCopy['ko-KR'];
  return navigationCopy['zh-CN'];
}

/** Locale label for one surface entry, shared by other navigation surfaces. */
export function getProductSurfaceLabel(locale: string, key: ProductSurfaceNavigationKey): string {
  return resolveNavigationCopy(locale).labels[key];
}
