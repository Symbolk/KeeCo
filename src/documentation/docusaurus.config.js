const config = {
  title: 'KeeCo 文档中心',
  tagline: '一个全局文档站，覆盖产品使用、工作区管理与平台运营',
  url: process.env.KEECO_DOCS_ORIGIN || 'http://localhost:4310',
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
                '@keeco/components': require('node:path').resolve(
                  __dirname,
                  '../client/components'
                ),
                '@keeco/shared/theme-core$': require.resolve('../client/shared/theme.ts'),
                '@keeco/shared': require('node:path').resolve(__dirname, '../client/shared')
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
