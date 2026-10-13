import { Select as AntSelect, Modal } from '@keeco/components/basic';
import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import type { ArtifactType, CollaborationArtifact } from '../collaborationArtifactView';
import { CollaborationArtifactWorkspace } from '../collaborationArtifactWorkspace';
import type { CollaborationReferenceItem } from '../collaborationSideItems';
import memberDesign from './fixtures/member-design.png';
import productDesign from './fixtures/product-design.png';

const examples: Array<[string, ArtifactType, string, string]> = [
  ['首页方案', 'design', '产品首页设计方案与交互原型', productDesign],
  [
    '发布计划',
    'document',
    'V2.0 版本发布计划与检查清单',
    '发布目标\n\n一、上线范围\n协作工作台、成果归档、成员管理。\n\n二、发布节奏\n9月16日 联调与验收\n9月18日 灰度发布\n9月20日 全量上线\n\n三、验收标准\n核心流程通过，数据完整，支持回滚。'
  ],
  [
    '核心模块代码',
    'code',
    '首页推荐模块实现与接口定义',
    'export interface Collaboration {\n  id: string;\n  title: string;\n  members: Member[];\n}\n\nexport async function loadWorkspace(id: string) {\n  const result = await client.get(id);\n  return {\n    artifacts: result.artifacts,\n    matters: result.matters\n  };\n}'
  ],
  [
    '用户调研数据',
    'dataset',
    '2026 Q3 用户调研原始数据',
    '访谈汇总 · 2026 Q3\n\n团队规模    样本数    满意度\n1–10 人       38       92%\n11–50 人      64       87%\n51–200 人     42       89%\n200 人以上    26       85%\n\n主要需求\n成果可追溯 · 持续协作 · 统一搜索'
  ],
  ['设计规范', 'design', '产品设计规范与组件库策略', memberDesign],
  [
    '测试报告',
    'report',
    '功能测试结果与遗留问题分析',
    '测试报告\n\n测试范围：协作、事项、成果\n测试用例：156\n通过：152\n待修复：4\n\n结论\n主流程已通过，建议完成边界问题修复后发布。'
  ],
  [
    '竞品分析报告',
    'document',
    '协作产品功能与体验对比',
    '竞品分析\n\n评估维度\n协作上下文、任务拆分、成果管理与知识沉淀。\n\n主要发现\n团队需要统一入口与连续的工作记录。'
  ],
  [
    'API 文档',
    'document',
    '接口定义、鉴权和接入说明',
    '接口文档\n\nGET /collaborations\n获取当前用户的协作列表\n\nGET /artifacts\n按类型与状态筛选成果\n\n返回字段\nid、title、type、version、updatedAt'
  ],
  [
    '成本优化表',
    'spreadsheet',
    '资源投入及季度成本测算',
    '成本测算\n\n项目       本季       下季\n计算资源   12,800    10,200\n存储资源    3,600     3,200\n协作工具    2,400     2,400\n\n预计节省：16%'
  ],
  [
    '产品季度复盘',
    'presentation',
    '关键成果、经验与后续行动',
    '季度复盘\n\n01 目标回顾\n02 用户反馈\n03 核心成果\n04 经验与改进\n05 下季度计划'
  ],
  [
    '上线检查清单',
    'other',
    '发布前准备与责任分工',
    '上线检查\n\n✓ 数据备份\n✓ 灰度方案\n✓ 告警规则\n✓ 回滚演练\n✓ 团队通知'
  ],
  [
    '跨团队协作体验优化与多端适配评审方案',
    'design',
    '覆盖长标题、不同摘要长度与多成员协作的排版验收',
    productDesign
  ]
];

export function createArtifactDesignFixtures(count: number): CollaborationArtifact[] {
  const activeCount = count > 13 ? Math.ceil(count * 0.4) : Math.min(5, count);
  return Array.from({ length: count }, (_, index) => {
    const [baseTitle, type, summary, content] = examples[index % examples.length]!;
    const title =
      index < examples.length
        ? baseTitle
        : `${baseTitle} · 第 ${Math.floor(index / examples.length) + 1} 轮`;
    const image = content === productDesign || content === memberDesign;
    const member = {
      id: `demo-member-${index % 4}`,
      name: ['周鹏', '产品助手', '设计助手', '研发助手'][index % 4]!,
      type: index % 4 === 0 ? ('human' as const) : ('agent' as const)
    };
    const version = (index % 3) + 1;
    const date = new Date(Date.UTC(2026, 8, 12, 2) - index * 3600000).toISOString();
    const source: CollaborationReferenceItem = {
      id: `design-artifact-${index}`,
      kind: 'generated',
      title,
      summary,
      mediaType: image ? 'image/png' : 'text/plain',
      content: image ? undefined : content,
      updatedAt: date
    };
    return {
      id: source.id,
      title,
      fileName: title,
      summary,
      type,
      status: index < activeCount ? 'in_progress' : 'completed',
      version,
      versionLabel: `v${version}`,
      updatedAt: date,
      createdAt: date,
      location: '会话 / 成果 / 产品研发',
      source,
      matter: {
        matterId: `demo-matter-${index % 3}`,
        title: ['首页改版', '版本发布', '用户调研'][index % 3]!,
        state: 'active',
        relation: 'produced_by'
      },
      members: [member, { id: 'demo-reviewer', name: '林晓', type: 'human' }],
      owner: member,
      createdBy: member,
      updatedBy: member,
      versions: Array.from({ length: version }, (_, i) => ({
        version: version - i,
        label: `v${version - i}`,
        current: i === 0,
        createdAt: date,
        createdBy: member.name,
        changeSummary: i === 0 ? '完善内容与细节，完成本轮评审修改' : '补充方案与协作反馈'
      })),
      activities: [
        { id: `activity-${index}`, actor: member.name, text: `更新了版本 v${version}`, at: date }
      ],
      relatedArtifactIds: [],
      favorite: false
    };
  });
}

export default function ArtifactDesignFixture(
  props: ComponentProps<typeof CollaborationArtifactWorkspace> & {
    onFixtureCountChange?: (count: number) => void;
  }
) {
  const [preview, setPreview] = useState<CollaborationReferenceItem>();
  const [count, setCount] = useState(() => {
    const value = Number(new URLSearchParams(window.location.search).get('designData') ?? 13);
    return Number.isFinite(value) ? Math.max(0, Math.min(200, Math.floor(value))) : 13;
  });
  const collection = useMemo(() => createArtifactDesignFixtures(count), [count]);
  useEffect(() => props.onFixtureCountChange?.(count), [count, props.onFixtureCountChange]);
  const realDataUrl = new URL(window.location.href);
  realDataUrl.searchParams.delete('designData');
  realDataUrl.searchParams.delete('designSuite');
  const previewUrls = useMemo(
    () =>
      Object.fromEntries(
        collection
          .filter((item) => item.source.mediaType === 'image/png')
          .map((item) => [
            item.id,
            examples[Number(item.id.split('-').at(-1)) % examples.length]![3]
          ])
      ),
    [collection]
  );
  return (
    <>
      <div role="note" className="artifact-design-fixture-note">
        本地演示数据
        <AntSelect
          aria-label="演示成果数量"
          value={String(count)}
          onChange={(selectedValue) => setCount(Number(selectedValue))}
          options={[
            ...[0, 1, 13, 24, 80, 200].map((value) => ({
              value: String(value),
              label: <>{value} 份成果</>
            }))
          ]}
        />
        <a href={realDataUrl.href}>返回真实数据</a>
      </div>
      <CollaborationArtifactWorkspace
        {...props}
        items={[]}
        matters={[]}
        artifactCollection={collection}
        previewUrls={previewUrls}
        collaborationId="local-design-fixture"
        onPreview={setPreview}
        onOpenMatter={undefined}
      />
      <Modal
        open={Boolean(preview)}
        title={preview?.title}
        footer={null}
        overlaySize="wide"
        onCancel={() => setPreview(undefined)}
      >
        {preview && previewUrls[preview.id] ? (
          <img style={{ width: '100%' }} src={previewUrls[preview.id]} alt={preview.title} />
        ) : (
          <pre style={{ whiteSpace: 'pre-wrap' }}>{preview?.content}</pre>
        )}
      </Modal>
    </>
  );
}
