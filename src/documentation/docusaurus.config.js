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
    },
    // 文档站只服务内部工作区，CSS 目标定为全部支持 :is() 的现代浏览器：
    // postcss-preset-env 因此不再激活 is-pseudo-class 转换，消除
    // TabControls.css 等处 `html :is(…, .a .b)` 不可展开选择器的构建警告。
    // 其余转换仍按目标浏览器的实际缺口按需激活。
    function modernDocsCssTargetsPlugin() {
      return {
        name: 'docs-modern-css-targets',
        configurePostCss(postcssOptions) {
          postcssOptions.plugins = postcssOptions.plugins.map((plugin) =>
            Array.isArray(plugin) &&
            String(plugin[0]).includes('postcss-preset-env')
              ? [
                  plugin[0],
                  { browsers: 'chrome >= 90, edge >= 90, firefox >= 88, safari >= 14' }
                ]
              : plugin
          );
          return postcssOptions;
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
