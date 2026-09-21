const { homeDocId, sections, collectSectionDocs } = require('./docs-map');
const includedDocuments = [
  `${homeDocId}.md`,
  ...sections.flatMap((section) => collectSectionDocs(section).map((item) => `${item.id}.md`))
];

const config = {
  title: '通明湖文档中心',
  tagline: '一个全局文档站，覆盖产品使用、工作区管理与平台运营',
  url: 'https://platform.tongming.ai',
  baseUrl: '/docs/',
  organizationName: 'tlaic',
  projectName: 'ai-platform-docs',
  trailingSlash: false,
  onBrokenLinks: 'throw',
  markdown: {
    hooks: {
      onBrokenMarkdownLinks: 'throw'
    }
  },
  i18n: {
    defaultLocale: 'zh-CN',
    locales: ['zh-CN']
  },
  presets: [
    [
      'classic',
      {
        docs: {
          path: './content',
          include: includedDocuments,
          routeBasePath: '/',
          sidebarPath: './sidebars.js',
          sidebarCollapsed: true,
          showLastUpdateTime: true
        },
        blog: false,
        theme: {
          customCss: './src/css/custom.css'
        }
      }
    ]
  ],
  plugins: [
    './plugins/local-search-plugin.js',
    function sharedUIAliasPlugin() {
      return {
        name: 'shared-ui-alias',
        configureWebpack() {
          return {
            resolve: {
              alias: {
                '@tlaic/shared/ui$':
                  require.resolve('../../src/client/shared/ui/ProtocolRouteGraphView.tsx'),
                '@tlaic/shared/ui/AdvancedSettings$':
                  require.resolve('../../src/client/shared/ui/AdvancedSettings.tsx'),
                '@tlaic/shared/ui/ProductSurfaceNavigation$':
                  require.resolve('../../src/client/shared/ui/ProductSurfaceNavigation.tsx'),
                '@tlaic/shared/appearanceTypography$':
                  require.resolve('../../src/client/shared/appearanceTypography.ts'),
                '@tlaic/shared/theme-core$': require.resolve('../../src/client/shared/theme.ts')
              }
            }
          };
        }
      };
    }
  ],
  themeConfig: {
    tableOfContents: {
      minHeadingLevel: 2,
      maxHeadingLevel: 3
    },
    colorMode: {
      defaultMode: 'light',
      disableSwitch: true,
      respectPrefersColorScheme: true
    },
    prism: {
      additionalLanguages: ['bash', 'json', 'toml', 'powershell']
    }
  }
};

module.exports = config;
