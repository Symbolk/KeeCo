const config = {
  title: '通明湖文档中心',
  tagline: '一个全局文档站，覆盖产品使用、工作区管理与平台运营',
  url: 'https://platform.tlaic.ac.cn',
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
          include: ['**/*.md'],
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
    './plugins/external-scripts.js',
    './plugins/local-search-plugin.js',
    function sharedUIAliasPlugin() {
      return {
        name: 'shared-ui-alias',
        configureWebpack() {
          return {
            resolve: {
              alias: {
                '@tlaic/shared/ui$': require.resolve('../client/shared/ui/ProtocolRouteGraphView.tsx'),
                '@tlaic/shared/ui/AdvancedSettings$':
                  require.resolve('../client/shared/ui/AdvancedSettings.tsx'),
                '@tlaic/shared/ui/ProductSurfaceNavigation$':
                  require.resolve('../client/shared/ui/ProductSurfaceNavigation.tsx'),
                '@tlaic/shared/appearanceTypography$':
                  require.resolve('../client/shared/appearanceTypography.ts'),
                '@tlaic/shared/theme-core$': require.resolve('../client/shared/theme.ts')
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
