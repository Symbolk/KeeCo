// These two files define the executable entry of every generated Bundle.
export function bundleLayout(profile) {
  return {
    'package.json': {
      name: profile.key,
      version: profile.version,
      keywords: ['灵玑', 'Klein'],
      type: 'module',
      exports: './index.mjs',
      description: `从当前会话已授权的网站标签读取 ${profile.name} 数据。`,
      i18n: {
        defaultLocale: 'zh-CN',
        translations: { 'zh-CN': { name: profile.name }, en: { name: profile.name } }
      },
      keeco: {
        generatedBy: 'Klein',
        runtime: {
          schemaVersion: 1,
          bundle: {
            platforms: ['desktop'],
            patch: ['cordis.patch.yml'],
            browserReads: 'contracts/catalog.json'
          }
        }
      }
    },
    'cordis.patch.yml': [{ insert: [{ id: 'compiled-site', name: profile.key }] }]
  };
}
