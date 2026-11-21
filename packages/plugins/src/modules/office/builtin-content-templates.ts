import type { OfficeTemplateFormat, OfficeTemplateSummary } from '@keeco/office';

interface ContentTemplate {
  name: string;
  description: string;
  tags: string[];
  format: OfficeTemplateFormat;
  palette: NonNullable<OfficeTemplateSummary['palette']>;
  pagePurposes?: string[];
}

const paper = (accent: string) => ({ ink: '000000', paper: 'FFFFFF', accent });
const letterhead = paper('FF0000');

export const BUILTIN_CONTENT: Record<string, ContentTemplate> = {
  'weekly.pptx': {
    name: '产品发布评审',
    tags: ['周报', '团队周报', '团队周会简报', '周例会', '产品上线', '发布周会'],
    description:
      '一张退票发出了两个报名码。对照两轮验收结果，和产品、研发一起定周四是否开放候补席。',
    format: 'pptx',
    palette: { ink: '173C39', paper: 'FAF8EF', accent: '086956' },
    pagePurposes: ['发布议题', '问题复现', '回执与规则', '验收对比', '复测分工', '放行条件']
  },
  'pitch.pptx': {
    name: '品牌包装提案',
    tags: ['路演', '客户提案', '客户试点提案', '售前方案', '包装选稿', '新品礼盒'],
    description: '给客户看两款秋日点心盒样，算清首批 300 套的价差，选一款送去打样。',
    format: 'pptx',
    palette: { ink: '392A24', paper: 'FBF5E9', accent: '9E4C33' },
    pagePurposes: ['选稿议题', '陈列需求', '盒样比较', '生产报价', '打样与签样', '定稿决定']
  },
  'special-report.pptx': {
    name: '季度经营复盘',
    tags: ['专项汇报', '专项进展汇报', '工作汇报', '进度汇报', '经营分析', '季度汇报'],
    description: '印厂多交了十笔订单，毛利却少了六万元。翻开工单对成本，会上敲定下季怎么报价。',
    format: 'pptx',
    palette: { ink: '382631', paper: 'FBF5EA', accent: '943D49' },
    pagePurposes: [
      '经营议题',
      '季度结果',
      '订单结构',
      '毛利变动',
      '订单底稿',
      '待查成本',
      '报价方案',
      '方案取舍',
      '试行复核',
      '会议决定'
    ]
  },
  'notice.docx': {
    name: '材料报送通知',
    tags: ['公文通知', '征集材料'],
    description: '向各部门收材料时，把报送清单、截止时间、接收人和补交办法写在同一份通知里。',
    format: 'docx',
    palette: letterhead
  },
  'request.docx': {
    name: '经费使用请示',
    tags: ['公文请示', '经费申请', '预算申请'],
    description: '申请一笔经费，列出数量、单价、预算来源和请批金额，方便审批人核对。',
    format: 'docx',
    palette: letterhead
  },
  'report.docx': {
    name: '工作进展情况报告',
    tags: ['公文报告', '情况报告'],
    description: '向上级报送办理进度，交代已办多少、还有哪些没办完，以及何时再报。',
    format: 'docx',
    palette: letterhead
  },
  'special-report.docx': {
    name: '专项工作进展报告',
    tags: ['专项汇报', '专项报告'],
    description: '以社区照明改造为例，逐项核对计划、实绩和现场记录，留下可归档的书面报告。',
    format: 'docx',
    palette: { ink: '193C48', paper: 'FFFFFF', accent: '855032' }
  },
  'article.docx': {
    name: '经验分享文章',
    tags: ['通用文章', '经验总结', '案例分享'],
    description: '从一次报修交班写起，把遇到的麻烦、改过的做法和现场观察写成一篇同事能借鉴的文章。',
    format: 'docx',
    palette: paper('754B35')
  },
  'project-brief.docx': {
    name: '项目立项书',
    tags: ['项目立项与需求', '需求分析', '立项申请'],
    description: '用两家门店的报修试点说明为什么要立项、先做哪些事，以及怎样判断试点有效。',
    format: 'docx',
    palette: paper('285568')
  },
  'project-plan.docx': {
    name: '试点实施计划',
    tags: ['项目实施计划', '项目排期'],
    description: '把试点拆成几段，给每段定好负责人、交付物和进入下一阶段的条件。',
    format: 'docx',
    palette: paper('25594F')
  },
  'project-minutes.docx': {
    name: '项目决议与行动清单',
    tags: ['项目会议纪要', '会议记录', '会议纪要'],
    description: '会后发给参会人，每项决定都有出处，每个待办都有接手人、截止日和交付对象。',
    format: 'docx',
    palette: paper('654A70')
  },
  'project-status.docx': {
    name: '项目进度周报',
    tags: ['项目进展报告', '项目周报'],
    description: '给没参加周会的人一页进展，列清已交付的工作、遇到的阻碍和下周需要谁帮忙。',
    format: 'docx',
    palette: paper('345B78')
  },
  'project-change.docx': {
    name: '项目变更申请单',
    tags: ['项目变更申请', '需求变更'],
    description: '以新增夜班提醒为例，把原约定、改动、工期影响和审批结果写在一张单子上。',
    format: 'docx',
    palette: paper('814A27')
  },
  'project-acceptance.docx': {
    name: '项目验收交接单',
    tags: ['项目验收与交接', '项目移交'],
    description: '交接时逐项核对交付物、验收证据和遗留问题，记录谁签收、谁继续跟进。',
    format: 'docx',
    palette: paper('355B49')
  },
  'summary.xlsx': {
    name: '门店月度经营对照表',
    tags: ['汇总表', '经营月报', '收支对比'],
    description:
      '填入两个月的收入、商品成本和费用，自动算出毛利与经营结余，差异原因就记在数字旁边。',
    format: 'xlsx',
    palette: { ink: '203F40', paper: 'F3F8F6', accent: '28635B' }
  }
};

const legacyReportPurposes = [
  '封面',
  '总体情况',
  '工作目标与范围',
  '目标完成情况',
  '重点任务进展',
  '主要做法与成效',
  '问题与风险',
  '下一步安排',
  '需协调与决策事项',
  '数据与材料来源'
];
const firstCatalogPurposes: Record<string, readonly string[]> = {
  'weekly.pptx': ['封面', '本周结论', '已交付事项', '指标对比', '下周分工', '待定事项'],
  'pitch.pptx': ['封面', '客户现状', '试点方案', '样本结果', '实施与验收', '待确认条件']
};

/** Older manifests stored a single purpose per page, without its source. */
export function isLegacyShippedPurpose(
  filename: string,
  hasCatalogCopy: boolean,
  index: number,
  purpose: string
): boolean {
  if (filename === 'special-report.pptx') {
    // A catalog upgrade could retain the original report topics along with its new name.
    return (
      legacyReportPurposes[index] === purpose ||
      (hasCatalogCopy && index === 5 && purpose === '验收方法')
    );
  }
  // The original weekly and pitch manifests had no shipped topics until catalog copy was added.
  return hasCatalogCopy && firstCatalogPurposes[filename]?.[index] === purpose;
}
