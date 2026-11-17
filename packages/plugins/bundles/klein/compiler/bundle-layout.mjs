function feature(key, zhName, enName, zhSummary, enSummary) {
  return {
    key,
    name: { 'zh-CN': zhName, en: enName },
    summary: { 'zh-CN': zhSummary, en: enSummary }
  };
}

function catalogFeatures(catalog, web) {
  if (catalog.schema === 'keeco.plane-handoff/1')
    return [
      feature(
        'plane_workflow',
        '创建项目、任务和迭代',
        'Create a project, work item and cycle',
        '通过原生表单依次创建，交还后核对人工保存的记录。',
        'Create records in Plane and verify changes after handback.'
      )
    ];
  if (!web)
    return catalog.tools.map(({ name, request }) =>
      feature(
        name,
        `读取 ${request.path}`,
        `Read ${request.path}`,
        '在已授权的网站标签中调用此 GET 接口，返回响应数据。',
        'Read the response from this GET endpoint in the authorized website tab.'
      )
    );

  const features = [
    feature(
      'web_inspect',
      '查看当前页面和表格',
      'Inspect the page and its table',
      '读取已登录页面上可见的菜单、筛选框、按钮、表头和数据行。',
      'Read visible menus, filters, buttons, column headings and rows on the signed-in page.'
    ),
    feature(
      'web_menu',
      '打开可见菜单',
      'Open a visible menu',
      '按页面上显示的菜单名展开子菜单或进入同一网站的页面。',
      'Expand a visible menu by name or open its page on the same site.'
    )
  ];
  const searchPages = new Set(
    catalog.elements
      .filter(
        (el) =>
          el.kind === 'button' &&
          /^(搜索|查询|检索|筛选|查找|search|filter|find|apply filters)$/iu.test(el.semantic_name)
      )
      .map((el) => el.page_id)
  );
  const fields = [
    ...new Set(
      catalog.elements
        .filter((el) => el.kind === 'input' && searchPages.has(el.page_id))
        .map((el) => el.semantic_name)
    )
  ];
  if (fields.length) {
    const examples = fields.slice(0, 8);
    features.push(
      feature(
        'web_search',
        '按条件查询表格',
        'Filter table rows',
        `在对应页面填写筛选条件并读取查询结果。编译识别的字段包括${examples.join('、')}。`,
        `Filter the table and read the results on the corresponding page. Compiled fields include ${examples.join(', ')}.`
      )
    );
  }
  return features;
}

// Earlier packages omit the public feature declaration.
export function bundleLayout(profile, web = false, catalog) {
  return {
    'package.json': {
      name: profile.key,
      version: profile.version,
      keywords: ['灵玑', 'Klein'],
      type: 'module',
      exports: './index.mjs',
      description:
        catalog?.schema === 'keeco.plane-handoff/1'
          ? '通过 Plane 原生表单创建项目、任务和迭代，支持人工接管与交还。'
          : web
            ? `在已登录的 ${profile.name} 网页中浏览菜单、筛选并读取表格。`
            : `从当前会话已授权的网站标签读取 ${profile.name} 数据。`,
      i18n: {
        defaultLocale: 'zh-CN',
        translations: { 'zh-CN': { name: profile.name }, en: { name: profile.name } }
      },
      keeco: {
        generatedBy: 'Klein',
        ...(catalog ? { features: catalogFeatures(catalog, web) } : {}),
        runtime: {
          schemaVersion: 1,
          bundle: {
            platforms: ['desktop'],
            patch: ['cordis.patch.yml'],
            ...(web
              ? { browserPages: 'contracts/catalog.json' }
              : { browserReads: 'contracts/catalog.json' })
          }
        }
      }
    },
    'cordis.patch.yml': [{ insert: [{ id: 'compiled-site', name: profile.key }] }]
  };
}
