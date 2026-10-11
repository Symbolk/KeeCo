import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, Tabs } from 'antd';
import { BookOpen } from 'lucide-react';
import { MarketDetailLayout } from '../../../src/client/app/pages/MarketDetailLayout';
import { PluginDocumentation } from '../../../src/client/app/pages/PluginDocumentation';
import { ResourceDocument } from '../../../src/client/shared/ui/resourceDocument/ResourceDocument';
import { ResourceFileBrowser } from '../../../src/client/shared/ui/resourceDocument/ResourceFileBrowser';

const markdown = `## 使用说明

这是合成的窄屏布局样例，不连接业务 API 或数据库。

## 宽表格

| 参数名称 | 参数含义 | 来源 | 约束 | 默认值 |
| --- | --- | --- | --- | --- |
| research_configuration | 用于说明输入参数与返回数据的对应关系 | 随包文档 | 必填 | 自动 |

## 长代码

\`\`\`json
{"description":"${'very-long-unbroken-code-value-'.repeat(12)}"}
\`\`\`

## 长链接与嵌套列表

[https://example.test/${'longpath'.repeat(18)}](https://example.test/)

- 第一层说明
  - 第二层说明
    - 第三层内容与适用范围，用于验证窄屏下正文仍然可读。
`;
const files = [
  { path: 'README.md', title: '插件说明', digest: 'synthetic-readme', content: markdown },
  {
    path: 'skills/research/references/checklist.md',
    title: '核查清单',
    digest: 'synthetic-checklist',
    content: '# 核查清单\n\n这是多级目录中的文件。'
  },
  {
    path: `references/${'long-file-name-'.repeat(9)}.md`,
    title: '长路径参考文档',
    digest: 'synthetic-reference',
    content: '# 参考资料\n\n[返回说明](../README.md)'
  }
];
function Fixture() {
  const [kind, setKind] = useState('插件');
  const [selectedPath, setSelectedPath] = useState('README.md');
  return (
    <>
      <nav id="controls" aria-label="样例类型">
        {['智能体', '技能', '插件'].map((name) => (
          <button key={name} onClick={() => setKind(name)}>
            {name}
          </button>
        ))}
      </nav>
      <main className="market-skill-detail-shell">
        <MarketDetailLayout
          name={`${kind} · ${'LongResourceName'.repeat(4)}`}
          description="验证手机下长标题、正文、来源信息与主要操作。"
          icon={<BookOpen size={24} />}
          onBack={() => setKind('插件')}
          actions={<Button type="primary">{kind === '插件' ? '安装插件' : '在会话中使用'}</Button>}
          facts={[
            { label: '发布者', value: '合成验收资料' },
            { label: '版本', value: '2026.10.11-long-version-description' },
            { label: '更新时间', value: '2026-10-11 12:00:00' }
          ]}
        >
          <Tabs
            className="market-skill-product-tabs"
            items={[
              {
                key: 'overview',
                label: '介绍',
                children:
                  kind === '插件' ? (
                    <PluginDocumentation files={files} />
                  ) : (
                    <ResourceDocument markdown={markdown} />
                  )
              },
              {
                key: 'files',
                label: '文件',
                children: (
                  <ResourceFileBrowser
                    files={files}
                    selectedPath={selectedPath}
                    onSelect={setSelectedPath}
                  >
                    <ResourceDocument
                      className="market-skill-file-markdown"
                      markdown={files.find((file) => file.path === selectedPath)?.content ?? ''}
                    />
                  </ResourceFileBrowser>
                )
              }
            ]}
          />
        </MarketDetailLayout>
      </main>
    </>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
