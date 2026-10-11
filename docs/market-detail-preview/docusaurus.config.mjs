/** A visual trial using the installed, unmodified Docusaurus classic theme. */
export default {
  title: 'KeeCo 应用商店',
  tagline: '智能体、技能与插件',
  url: 'http://localhost:5184',
  baseUrl: '/market-docs-preview/',
  trailingSlash: true,
  onBrokenLinks: 'throw',
  i18n: { defaultLocale: 'zh-Hans', locales: ['zh-Hans'] },
  presets: [
    [
      'classic',
      {
        docs: {
          routeBasePath: '/',
          sidebarPath: './sidebars.mjs',
          showLastUpdateAuthor: false,
          showLastUpdateTime: false
        },
        blog: false,
        pages: false,
        sitemap: false
      }
    ]
  ],
  themeConfig: {
    navbar: {
      title: 'KeeCo',
      items: [
        { type: 'doc', docId: 'agent', label: '智能体', position: 'left' },
        { type: 'doc', docId: 'skill', label: '技能', position: 'left' },
        { type: 'doc', docId: 'plugin', label: '插件', position: 'left' },
        { label: '返回应用商店', href: 'http://localhost:8080/market', position: 'right' }
      ]
    },
    announcementBar: {
      id: 'market-detail-visual-trial',
      content: '详情样式预览 · Docusaurus 经典主题 · 示例按钮不会安装或启动资源',
      isCloseable: false
    },
    colorMode: { defaultMode: 'light', respectPrefersColorScheme: false },
    docs: { sidebar: { hideable: true } },
    prism: { additionalLanguages: ['bash', 'json'] },
    tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 3 }
  }
};
