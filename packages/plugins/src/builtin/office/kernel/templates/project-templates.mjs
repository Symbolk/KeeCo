/** Project working documents and the default editorial Word design. */
import { W, p, style as baseStyle, noIndent, pack } from './word-templates.mjs';

const keep = '<w:keepNext/><w:keepLines/>';
const zeroIndent = noIndent.replace('w:firstLine="0"', 'w:firstLine="0" w:firstLineChars="0"');
const leading = (line, before = 0, after = 0) =>
  `<w:spacing w:before="${before}" w:after="${after}" w:line="${line}" w:lineRule="exact"/>`;
function style(id, name, font, size, para = '', extra = '') {
  const latin = font === '宋体' ? 'Times New Roman' : 'Arial';
  let xml = baseStyle(id, name, font, size, para, extra)
    .replace(`w:ascii="${font}"`, `w:ascii="${latin}"`)
    .replace(`w:hAnsi="${font}"`, `w:hAnsi="${latin}"`);
  if (id === 'Title' || id.startsWith('Heading'))
    xml = xml.replace('<w:pPr>', '<w:next w:val="Normal"/><w:qFormat/><w:pPr>');
  return xml;
}
function styles(article = false) {
  const heading = (level, size, before, after) =>
    style(
      `Heading${level}`,
      `${level}级标题`,
      '黑体',
      size,
      zeroIndent +
        '<w:jc w:val="left"/>' +
        leading((size + 6) * 20, before, after) +
        keep +
        `<w:outlineLvl w:val="${level - 1}"/>`,
      '<w:b/><w:color w:val="000000"/>'
    );
  return (
    `<w:styles xmlns:w="${W}">` +
    style(
      'Normal',
      '正文',
      '宋体',
      12,
      '<w:ind w:left="0" w:right="0" w:firstLine="480" w:firstLineChars="200"/><w:jc w:val="both"/><w:widowControl/>' +
        leading(400),
      '<w:color w:val="000000"/>'
    ) +
    style(
      'Title',
      article ? '文章标题' : '材料标题',
      '黑体',
      18,
      zeroIndent + '<w:jc w:val="center"/>' + leading(480, 0, 320) + keep,
      '<w:b/><w:color w:val="000000"/>'
    ) +
    style(
      'Subtitle',
      '署名与版本',
      '宋体',
      10.5,
      zeroIndent + '<w:jc w:val="center"/>' + leading(300, 0, 240),
      '<w:color w:val="596675"/>'
    ) +
    style('Lead', '导语', '宋体', 12, leading(400, 0, 120)) +
    heading(1, 15, 240, 120) +
    heading(2, 13, 200, 100) +
    heading(3, 12, 160, 80) +
    style(
      'Quote',
      '引用',
      '宋体',
      11,
      '<w:ind w:left="440" w:right="440" w:firstLine="0" w:firstLineChars="0"/>' +
        leading(360, 120, 120),
      '<w:color w:val="4A5560"/>'
    ) +
    style(
      'Caption',
      '题注与来源',
      '宋体',
      10,
      zeroIndent + '<w:jc w:val="left"/>' + leading(300, 100, 120),
      '<w:color w:val="596675"/>'
    ) +
    style(
      'TableText',
      '表格正文',
      '宋体',
      10.5,
      zeroIndent + '<w:jc w:val="left"/><w:widowControl/>' + leading(300)
    ) +
    style(
      'TableHeader',
      '表头',
      '黑体',
      10.5,
      zeroIndent + '<w:jc w:val="left"/>' + leading(300) + keep,
      '<w:b/><w:color w:val="000000"/>'
    ) +
    style(
      'ListNumber',
      '编号列表',
      '宋体',
      12,
      '<w:ind w:left="420" w:hanging="420" w:firstLineChars="0"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' +
        leading(400)
    ) +
    style('PageNumber', '页码', 'Arial', 10, zeroIndent + leading(300)) +
    '<w:style w:type="table" w:styleId="ThemeTable"><w:name w:val="资料表"/>' +
    '<w:tblPr><w:tblBorders>' +
    ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map((edge) => `<w:${edge} w:val="single" w:sz="4" w:color="CBD2D9"/>`)
      .join('') +
    '</w:tblBorders><w:tblCellMar><w:top w:w="100" w:type="dxa"/><w:bottom w:w="100" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr>' +
    '<w:tblStylePr w:type="firstRow"><w:rPr><w:b/><w:color w:val="000000"/></w:rPr><w:tcPr><w:shd w:val="clear" w:fill="EDF0F3"/></w:tcPr></w:tblStylePr></w:style></w:styles>'
  );
}
const numbering = `<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:tabs><w:tab w:val="num" w:pos="420"/></w:tabs><w:ind w:left="420" w:hanging="420"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
const section = (heading, text) => p('Heading1', heading) + p('Normal', text);
const grid = (rows, widths) => {
  widths ??= Array.from(
    { length: rows[0].length },
    (_, i) => Math.floor(9298 / rows[0].length) + (i === 0 ? 9298 % rows[0].length : 0)
  );
  return (
    '<w:tbl><w:tblPr><w:tblStyle w:val="ThemeTable"/><w:tblW w:w="9298" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblLook w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/></w:tblPr><w:tblGrid>' +
    widths.map((width) => `<w:gridCol w:w="${width}"/>`).join('') +
    '</w:tblGrid>' +
    rows
      .map(
        (row, i) =>
          '<w:tr><w:trPr><w:cantSplit/>' +
          (i === 0 ? '<w:tblHeader/>' : '') +
          '</w:trPr>' +
          row
            .map(
              (text, j) =>
                `<w:tc><w:tcPr><w:tcW w:w="${widths[j]}" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>${p(i === 0 ? 'TableHeader' : 'TableText', text)}</w:tc>`
            )
            .join('') +
          '</w:tr>'
      )
      .join('') +
    '</w:tbl>'
  );
};
const meta = (label) =>
  p('Subtitle', `[项目名称]\u3000｜\u3000${label}：[日期 / 周期]\u3000｜\u3000版本：[版本]`);
const sources = () =>
  p('Heading2', '依据与修订') +
  grid([
    ['材料 / 版本', '位置或链接', '本次修订'],
    ['[已确认的需求 / 合同 / 决议]', '[受控位置]', '[变更内容 / 编写人 / 日期]']
  ]);
const sourceNote = () =>
  p('Caption', '依据：[材料名称、版本及受控位置]。修订：[变更内容、编写人及日期]。');

export function articleWord() {
  const body =
    p('Title', '[文章标题]') +
    p('Subtitle', '[作者]　｜　[日期]') +
    p('Lead', '[直接交代本文讨论的问题、适用对象和核心判断。]') +
    section(
      '[用具体观点命名小节]',
      '[从一个事实、问题或案例展开。说明它为什么与读者有关，再给出判断及依据。每段围绕一个意思，段落之间承接自然。]'
    ) +
    p(
      'Normal',
      '[用已核实的资料解释关键原因、条件或影响。数据写明时间、单位和范围；引用标明出处，推断与事实分开。]'
    ) +
    p('Heading2', '[需要进一步展开的论点]') +
    p('Normal', '[补充对照、例子或反例，回应读者可能提出的问题。短文不需要强行保留所有层级。]') +
    p('Quote', '[可选：准确引文及作者 / 来源。不引用时删除本段。]') +
    section(
      '[结尾：结论或下一步]',
      '[回到开头的问题，写清结论的适用范围，或给出可执行的建议。不要重复全文，也不要追加泛泛的展望和保证。]'
    ) +
    p('Caption', '资料来源：[名称、日期、页码或链接；无外部引用时删除。]');
  return pack(body, styles(true), false, numbering, true);
}

export const PROJECT_TEMPLATE_NAMES = [
  'project-brief',
  'project-plan',
  'project-minutes',
  'project-status',
  'project-change',
  'project-acceptance'
];
export function projectWord(kind) {
  let body;
  switch (kind) {
    case 'project-brief':
      body =
        p('Title', '项目立项与需求说明') +
        meta('编制日期') +
        section(
          '01　为什么启动',
          '[说明当前问题、受益对象和预期变化。已有事实附来源，未经验证的假设单独列出。]'
        ) +
        grid([
          ['目标 / 成功标准', '验证方法', '确认人'],
          ['[预期结果与衡量口径]', '[验收数据 / 测试 / 评审]', '[角色 / 姓名]']
        ]) +
        section(
          '02　范围与边界',
          '[写清本期要交付什么，以及不包含什么。需求未达成共识的部分列为待确认，不视为已授权。]'
        ) +
        grid([
          ['交付物', '包含内容', '不包含内容'],
          ['[交付物及版本]', '[边界]', '[排除项 / 后续阶段]']
        ]) +
        p('Heading2', '发起与负责') +
        grid([
          ['发起人', '项目负责人', '使用 / 接收方'],
          ['[姓名 / 职责]', '[姓名 / 职责]', '[姓名 / 职责]']
        ]) +
        p('Heading1', '03　可行性与约束') +
        grid([
          ['约束 / 假设', '依据与影响', '核实责任 / 期限'],
          ['[时间 / 预算 / 资源]', '[依据 / 不满足的后果]', '[责任人 / 日期]'],
          ['[待验证假设]', '[验证方法]', '[责任人 / 日期]']
        ]) +
        section(
          '04　方案与启动条件',
          '[说明拟采用方案、备选方案及选择理由。列明启动前必须满足的资源、授权和依赖条件。]'
        ) +
        grid([
          ['需确认事项', '建议', '确认状态 / 证据'],
          ['[范围 / 资源 / 启动时间]', '[建议内容]', '[待确认；确认人、日期及记录]']
        ]) +
        sourceNote();
      break;
    case 'project-plan':
      body =
        p('Title', '项目实施计划') +
        meta('计划基准日期') +
        section(
          '01　目标与计划基准',
          '[引用已确认的范围、成功标准和版本。明确本计划的周期及更新条件。]'
        ) +
        p('Heading1', '02　交付物与工作分解') +
        grid(
          [
            ['阶段与时间', '工作与交付物', '责任角色', '完成依据'],
            ['[准备 / 起止日期]', '[范围、资料与授权清单]', '[角色]', '[确认记录]'],
            ['[实施 / 起止日期]', '[整理、配置与验证成果]', '[角色]', '[验证记录]'],
            ['[试用 / 起止日期]', '[试用结果与问题清单]', '[角色]', '[试用记录]'],
            ['[整改 / 起止日期]', '[问题修复与复核结果]', '[角色]', '[复核记录]'],
            ['[验收交接 / 起止日期]', '[验收材料与维护交接]', '[角色]', '[验收及交接记录]']
          ],
          [2200, 2998, 1500, 2600]
        ) +
        p('Heading1', '03　里程碑与依赖') +
        grid([
          ['里程碑 / 日期', '前置条件', '交付与确认'],
          ['[范围确认 / 日期]', '[资料与授权 / 最迟到位日]', '[范围基准 / 确认人]'],
          ['[开放试用 / 日期]', '[配置验证、试点人员到位]', '[试用版本 / 确认依据]'],
          ['[验收交接 / 日期]', '[整改关闭及未决问题处理]', '[验收结论 / 接收人]']
        ]) +
        p('Heading1', '04　资源与风险') +
        grid([
          ['资源 / 成本项', '估算依据', '来源 / 负责人'],
          ['[项目协调]', '[人日及估算假设]', '[负责人 / 到位日期]'],
          ['[内容整理]', '[工作量及估算假设]', '[负责人 / 到位日期]'],
          ['[系统配置与验证]', '[工作量及估算假设]', '[负责人 / 到位日期]']
        ]) +
        p('Heading2', '风险应对') +
        grid([
          ['风险 / 触发条件', '应对措施', '责任 / 升级条件'],
          ['[上游授权或资料延期]', '[预防 / 应急措施]', '[责任人 / 何时升级]'],
          ['[质量或使用效果不达标]', '[验证 / 整改安排]', '[责任人 / 何时升级]']
        ]) +
        p('Heading1', '05　协作与变更') +
        grid([
          ['沟通事项', '参与人 / 频率', '产物与存放位置'],
          ['[进展 / 风险 / 决策]', '[姓名 / 节奏]', '[报告 / 纪要 / 链接]']
        ]) +
        p(
          'Normal',
          '[明确范围、期限和成本变更由谁评估、谁决定；批准后更新哪些基准。未批准的变更保持待决状态。]'
        ) +
        sources();
      break;
    case 'project-minutes':
      body =
        p('Title', '项目会议纪要') +
        meta('会议日期') +
        grid([
          ['时间 / 地点', '主持 / 记录', '参会 / 缺席'],
          ['[起止时间 / 地点]', '[姓名 / 姓名]', '[姓名 / 姓名]']
        ]) +
        section(
          '01　议题与讨论',
          '[按议题记录关键事实、不同意见及依据，不将个人建议写成集体决定。]'
        ) +
        grid([
          ['议题', '讨论要点 / 分歧', '材料来源'],
          ['[议题一]', '[事实 / 意见 / 分歧]', '[材料及版本]'],
          ['[议题二]', '[事实 / 意见 / 分歧]', '[材料及版本]']
        ]) +
        p('Heading1', '02　已形成的决定') +
        grid([
          ['决定内容', '决定人 / 权限依据', '生效条件'],
          ['[确已确认的决定]', '[姓名 / 决策依据]', '[时间 / 前置条件]']
        ]) +
        p('Heading1', '03　行动项') +
        grid(
          [
            ['行动 / 产出', '责任人', '截止日期', '完成证据'],
            ['[具体动作与交付物]', '[姓名]', '[日期]', '[链接 / 接收人]'],
            ['[具体动作与交付物]', '[姓名]', '[日期]', '[链接 / 接收人]']
          ],
          [2998, 1500, 1800, 3000]
        ) +
        p('Heading1', '04　待决与待核实') +
        grid([
          ['事项 / 未决原因', '需要谁处理', '处理期限'],
          ['[分歧 / 缺失证据]', '[姓名 / 所需输入]', '[日期 / 后续会议]']
        ]) +
        section(
          '05　复核与分发',
          '[复核人、反馈期限、收件范围和受控材料位置。未回复不自动视为同意。修订须保留原决定及变更依据。]'
        ) +
        sourceNote();
      break;
    case 'project-status':
      body =
        p('Title', '项目进展报告') +
        meta('报告周期') +
        section(
          '01　本期判断',
          '[概括已完成结果、相对基准的偏差及当前最需要处理的事项。进度百分比须说明计算口径。]'
        ) +
        grid([
          ['交付物 / 里程碑', '基准 / 当前预测', '本期结果与证据'],
          ['[事项一]', '[日期 / 日期]', '[完成状态 / 链接]'],
          ['[事项二]', '[日期 / 日期]', '[完成状态 / 链接]']
        ]) +
        p('Heading1', '02　偏差与影响') +
        grid([
          ['偏差事项', '原因与影响', '纠偏措施 / 责任'],
          ['[进度 / 成本 / 质量]', '[证据及影响范围]', '[措施 / 责任人 / 日期]']
        ]) +
        p('Caption', '统计截至：[日期]　基准版本：[版本]　数据来源：[位置及口径]') +
        p('Heading1', '03　问题、风险与变更') +
        grid([
          ['类型 / 事项', '影响 / 触发条件', '处置与状态'],
          ['[已发生的问题]', '[影响及证据]', '[措施 / 责任人 / 期限]'],
          ['[尚未发生的风险]', '[触发条件及影响]', '[应对 / 责任人]'],
          ['[变更申请]', '[范围 / 期限 / 成本影响]', '[申请状态 / 决策记录]']
        ]) +
        p('Heading1', '04　下期安排与所需支持') +
        grid([
          ['交付物 / 支持事项', '责任 / 协作方', '期限 / 完成标准'],
          ['[行动及可核验产出]', '[姓名 / 协作方]', '[日期 / 标准]'],
          ['[需协调的具体事项]', '[决定人 / 所需输入]', '[最迟决定时间]']
        ]) +
        sources();
      break;
    case 'project-change':
      body =
        p('Title', '项目变更申请') +
        meta('申请日期') +
        grid([
          ['申请编号', '提出人', '状态'],
          ['[业务编号]', '[姓名 / 职责]', '待评估']
        ]) +
        section(
          '01　变更原因',
          '[说明触发事件、原假设变化及不变更的影响，引用问题记录或已核实证据。]'
        ) +
        grid([
          ['涉及基准 / 版本', '变更前', '拟变更后'],
          ['[范围 / 交付物 / 计划]', '[原约定]', '[拟调整内容]'],
          ['[验收标准 / 资源]', '[原约定]', '[拟调整内容]']
        ]) +
        section(
          '02　备选方案',
          '[比较执行变更、保留原方案或其他替代方案，说明成本、收益和限制。]'
        ) +
        p('Heading1', '03　影响评估') +
        grid([
          ['评估维度', '影响及测算依据', '评估人'],
          ['范围 / 质量 / 验收', '[交付物及标准的变化]', '[姓名 / 日期]'],
          ['工期 / 依赖', '[关键节点及上下游影响]', '[姓名 / 日期]'],
          ['成本 / 资源 / 风险', '[增减金额、工作量及风险]', '[姓名 / 日期]']
        ]) +
        p('Heading1', '04　决策与执行条件') +
        grid([
          ['决策结果', '决定人 / 日期', '证据位置'],
          ['待决定', '[有权决定人 / 日期]', '[正式决策记录]']
        ]) +
        p(
          'Normal',
          '[决定后填写批准范围、生效条件、执行责任人和回退条件。批准前不更新已批准基准，不将申请等同授权。]'
        ) +
        sources();
      break;
    case 'project-acceptance':
      body =
        p('Title', '项目验收与交接') +
        meta('验收日期') +
        section(
          '01　范围与参与方',
          '[写明本次验收的交付物、版本、约定依据及不在本次范围内的事项。列明提交、验证和接收责任人。]'
        ) +
        grid(
          [
            ['交付物 / 版本', '约定标准', '验证方法 / 证据', '结果'],
            ['[交付物一]', '[可判定标准]', '[方法 / 记录位置]', '待核验'],
            ['[交付物二]', '[可判定标准]', '[方法 / 记录位置]', '待核验']
          ],
          [2200, 2598, 2900, 1600]
        ) +
        p('Heading1', '02　遗留问题') +
        grid([
          ['问题 / 影响', '处理责任 / 期限', '复验依据'],
          ['[缺陷 / 未交付项]', '[姓名 / 日期]', '[关闭标准 / 记录]']
        ]) +
        p('Heading1', '03　交接清单') +
        grid([
          ['资料 / 资产 / 权限', '版本 / 位置', '交出 / 接收 / 状态'],
          ['[交付文件及使用说明]', '[版本 / 受控位置]', '[姓名 / 姓名 / 待交接]'],
          ['[运维责任 / 支持约定]', '[服务范围 / 联系方式]', '[负责人 / 接收状态]'],
          ['[必要权限及资源]', '[授权记录位置；不填密码]', '[授予方 / 接收方 / 状态]']
        ]) +
        p('Heading1', '04　验收结论与确认') +
        grid([
          ['结论', '确认人 / 日期', '决定依据'],
          ['待确认', '[有权确认人 / 日期]', '[验收记录及决定位置]']
        ]) +
        p(
          'Normal',
          '[根据实际证据填写通过、附条件通过或不通过及理由。附条件通过须明确条件、期限和关闭责任；未确认不视为完成验收。]'
        ) +
        sources();
      break;
    default:
      throw new Error(`Unknown project template: ${kind}`);
  }
  return pack(body, styles(), false, numbering);
}
