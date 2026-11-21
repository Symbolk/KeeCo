export function bundleLayout(profile, plan) {
  return {
    'package.json': {
      name: profile.key,
      version: profile.version,
      keywords: ['灵玑', 'Klein'],
      type: 'module',
      exports: './index.mjs',
      description: plan.description || plan.id,
      i18n: {
        defaultLocale: 'zh-CN',
        translations: { 'zh-CN': { name: profile.name }, en: { name: profile.name } }
      },
      keeco: {
        generatedBy: 'Klein',
        features: [
          {
            key: 'run_workflow',
            name: { 'zh-CN': plan.id, en: plan.id },
            summary: { 'zh-CN': plan.description || plan.id, en: plan.description || plan.id }
          }
        ],
        runtime: {
          schemaVersion: 1,
          bundle: {
            platforms: ['desktop'],
            patch: ['cordis.patch.yml'],
            browserPages: 'contracts/bundle.json'
          }
        }
      }
    },
    'cordis.patch.yml': [
      {
        keeco: {
          specVersion: '1.1',
          displayName: profile.name,
          summary: plan.description || plan.id,
          purpose: 'tasks',
          section: 'apps',
          tags: [{ 'zh-CN': '网页自动化', en: 'Web automation' }],
          capabilities: [
            {
              kind: 'tool',
              id: 'run_workflow',
              entry: 'compiled-site',
              version: profile.version,
              title: plan.id,
              description:
                (plan.description || plan.id) +
                '。开始时传 action=start 和 input，用户交还原标签后传 action=resume。',
              input: {
                type: 'object',
                properties: {
                  action: { type: 'string', enum: ['start', 'resume'] },
                  input: plan.input_schema,
                  resourceId: { type: 'string' }
                },
                required: ['action'],
                additionalProperties: false
              },
              output: { type: 'object' },
              effect: 'external-unknown',
              permissions: [{ resourceType: 'session-browser', action: 'interact' }]
            }
          ]
        }
      },
      { insert: [{ id: 'compiled-site', name: profile.key }] }
    ]
  };
}
