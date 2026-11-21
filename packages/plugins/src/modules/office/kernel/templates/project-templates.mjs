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
function styles(accent, tint, article = false) {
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
      `<w:b/><w:color w:val="${accent}"/>`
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
      article ? 18 : 23,
      zeroIndent +
        (article ? '<w:jc w:val="center"/>' : '') +
        leading(article ? 480 : 620, 0, 90) +
        keep,
      '<w:b/><w:color w:val="000000"/>'
    ) +
    style(
      'Subtitle',
      '署名与版本',
      '宋体',
      10.5,
      zeroIndent + (article ? '<w:jc w:val="center"/>' : '') + leading(300, 0, 220),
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
    ['bottom', 'insideH']
      .map((edge) => `<w:${edge} w:val="single" w:sz="4" w:color="CBD2D9"/>`)
      .join('') +
    '</w:tblBorders><w:tblCellMar><w:top w:w="100" w:type="dxa"/><w:bottom w:w="100" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr>' +
    `<w:tblStylePr w:type="firstRow"><w:rPr><w:b/><w:color w:val="${accent}"/></w:rPr><w:tcPr><w:shd w:val="clear" w:fill="${tint}"/></w:tcPr></w:tblStylePr></w:style></w:styles>`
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
const projectInfo = (dateField) => p('Subtitle', '[示例项目：门店设备报修试点]　·　' + dateField);
const heading = (text) => p('Heading1', text);
const note = (text) => p('Caption', text);

export function articleWord() {
  const body =
    p('Title', '一张报修单怎样交给下一班') +
    p('Subtitle', '[示例稿]　·　[作者]　·　[日期]') +
    p(
      'Lead',
      '晚班接手时，制冰机已经停了两个小时。交班本上写着“已报修”，却没有工单号。接班人只好重新给维修师傅打电话。'
    ) +
    section(
      '交班本上少了什么',
      '第一班知道师傅已经接单，第二班需要知道的却是师傅几点到、没来找谁。两个人看的是同一行字，手上的信息差了一截。'
    ) +
    section(
      '我们把交班记录改成了三行',
      '第一行写设备位置和故障现象，第二行记工单号和接单人，最后一行留给接班人，写下次跟进时间。再遇到停机，接班人可以直接拿工单号查进度。'
    ) +
    p(
      'Quote',
      '制冰机仍停用，工单 WX-018。维修师傅约 15:00 到店。晚班值班长 15:15 前核对到店情况，再回填工单。'
    ) +
    section(
      '怎么判断这三行有没有用',
      '下次抽查时，请一位没参加上班交接的同事读记录，看他能否找到工单、说出下一步、联系到接单人。哪一处还要靠问人，就改哪一栏。'
    ) +
    note('案例记录　[门店及班次]　　核对材料　[交班记录或工单位置]');
  return pack(body, styles('754B35', 'F3ECE5', true), false, numbering, true);
}

const projects = {
  'project-brief': {
    colors: ['285568', 'E6F0F2'],
    body: () =>
      p('Title', '项目立项书') +
      projectInfo('立项评审　[日期]') +
      section(
        '为什么先做两家店',
        '设备停用后，值班员在群里报修，下一班常找不到维修进度。本次先在两家门店试行统一工单，由店长拿最近十单检验交接是否顺畅。'
      ) +
      heading('交付范围') +
      grid(
        [
          ['本期交付', '交给谁', '本次不含'],
          ['手机报修表、工单清册', '两家试点门店的值班长', '更换设备、采购配件'],
          ['交班记录和抽查表', '区域运营负责人', '其他门店上线']
        ],
        [3300, 3100, 2898]
      ) +
      heading('怎样算做成') +
      grid(
        [
          ['验收项', '核对方法', '负责人'],
          [
            '十张工单均能追溯到报修人、设备和接单人',
            '从两家店的清册抽十单，逐单核对原记录',
            '[区域运营负责人]'
          ],
          [
            '换班后仍能查到待办',
            '交给下一班一张未完工单，请接班人找到下一次跟进时间',
            '[门店值班长]'
          ]
        ],
        [3500, 3698, 2100]
      ) +
      heading('启动前要定下的事') +
      p(
        'Normal',
        '区域运营确认试点门店和负责人。两位店长各留出一次交班演练时间，并确认员工能在门店手机上打开报修表。'
      ) +
      note('发起人　[姓名]　　项目负责人　[姓名]　　立项意见　[决定及日期]') +
      note('依据　[交班记录与设备报修清册的位置、版本]')
  },
  'project-plan': {
    colors: ['25594F', 'E6F1EC'],
    body: () =>
      p('Title', '试点实施计划') +
      projectInfo('启动日　[日期]　·　基准版本　[版本]') +
      section(
        '交付目标',
        '用两周走完报修、接单、交班、关单四步。两家门店各提供五张工单，由区域运营抽查十张原记录。'
      ) +
      heading('排期与交付物') +
      grid(
        [
          ['时间', '交付物', '负责人', '交给下一棒的条件'],
          ['第一周周一', '设备清单、报修入口', '门店店长', '两家店都能扫码报修'],
          ['第一周周三', '值班试用记录', '值班长', '每店至少一单走完交班'],
          ['第二周周三', '十张工单清册', '运营专员', '原单可查、责任人可联系'],
          ['第二周周五', '抽查表和遗留清单', '区域运营', '逐单核对并记录接收意见']
        ],
        [1700, 2650, 1600, 3348]
      ) +
      heading('开工条件与人手') +
      grid(
        [
          ['要提前落实的事', '预计占用', '最迟确认'],
          ['店长提供设备编号、安排两班人员', '每店半天', '启动前一个工作日'],
          ['维修组指定接单人和替班人', '每班一名接单人', '第一次演练前']
        ],
        [4000, 2400, 2898]
      ) +
      heading('遇到延期怎么办') +
      p(
        'Normal',
        '试点表单打不开时，值班长先登记纸质工单号，恢复后由当班人员补录。第二周周三仍少于十张样本，运营专员当日提请项目负责人调整验收时间。'
      ) +
      note('每周五由 [项目负责人] 汇总未结工单。范围或工期有变动，待 [批准人] 确认后更新排期。') +
      note('基准材料　[立项书版本]　　计划与工单存放位置　[链接]')
  },
  'project-minutes': {
    colors: ['654A70', 'F1EBF3'],
    body: () =>
      p('Title', '项目决议与行动清单') +
      projectInfo('试点周会　[会议日期]') +
      p(
        'Lead',
        '本次只讨论一件事：未修好的设备换班后由谁跟。两家门店都带来了一张尚未关单的记录。'
      ) +
      note('主持　[主持人]　　记录　[记录人]　　参会　[门店、维修和运营代表]') +
      heading('会上定下的事') +
      grid(
        [
          ['决定', '谁确认', '何时生效'],
          ['交班时保留原工单号，由接班值班长接手跟进', '[两店店长]', '本周下一次交班'],
          ['维修组在原单上更新预计到店时间', '[维修组负责人]', '收到下一张报修单时']
        ],
        [4650, 2200, 2448]
      ) +
      heading('散会后谁来做') +
      grid(
        [
          ['行动', '责任人', '截止', '交付给谁'],
          ['给交班本加一栏“下次跟进时间”', '[值班长]', '[日期]', '两店各发一张交班样张给运营'],
          ['抽两张未结工单，核对接班人能否找到', '[运营专员]', '[日期]', '下次周会看原单和抽查结果']
        ],
        [3200, 1500, 1300, 3298]
      ) +
      section(
        '还没定的事',
        '店长提出增加自动提醒。维修组先核对夜班能否接收提醒，运营专员在 [下次会议日期] 带回测试结果，再决定是否改表。'
      ) +
      note('会后核对　[复核人、反馈期限]　　原始记录与材料　[会议记录位置]')
  },
  'project-status': {
    colors: ['345B78', 'E9EFF5'],
    body: () =>
      p('Title', '项目进度周报') +
      projectInfo('第二周　[报告起止日期]') +
      section(
        '本周进展',
        '两家店共提交十张工单，八张能查到完整交接记录。另两张还缺接班人的跟进时间。周五验收前，店长需要把这两单补齐并交给运营复核。'
      ) +
      heading('计划与实际') +
      grid(
        [
          ['交付项', '本周目标', '截至周三', '核对材料'],
          ['门店接入', '2 家', '2 家', '两店各一笔试报记录'],
          ['可追溯工单', '10 单', '8 单', '十单抽查表、交班本'],
          ['交班演练', '每店 1 次', '两店各完成 1 次', '各店值班长的演练记录']
        ],
        [2298, 1600, 2400, 3000]
      ) +
      heading('哪项拖了进度') +
      p(
        'Normal',
        '两张夜班工单只写了“待维修”。店长在本周四交班前联系当班人员核实，并在原单补记下一次跟进时间。'
      ) +
      heading('接下来三件事') +
      grid(
        [
          ['期限', '由谁跟进', '完成凭据'],
          ['周四交班前', '两店店长', '两张补记后的原工单'],
          ['周五上午', '运营专员', '十单复核表及遗留项'],
          ['周五下班前', '区域运营负责人', '是否接收试点的书面意见']
        ],
        [1898, 2600, 4800]
      ) +
      note('统计口径　每个工单号计一次，重复报修合并。数据截至 [时刻]，原始清册 [位置]。')
  },
  'project-change': {
    colors: ['814A27', 'F6EEE4'],
    body: () =>
      p('Title', '项目变更申请单') +
      projectInfo('申请编号　[编号]　·　申请人　[姓名]') +
      section(
        '申请增加夜班提醒',
        '值班长需要在预计到店时间收到提醒。原计划只记录跟进时间，现申请增加一条到点提醒，并为夜班补测一次。'
      ) +
      heading('原约定和拟调整内容') +
      grid(
        [
          ['涉及项目', '已确认的基准', '拟变更'],
          ['交付范围', '工单记录下一次跟进时间', '新增夜班提醒及送达记录'],
          ['验收安排', '周五抽查十张工单', '原抽查照常；提醒功能另测一晚']
        ],
        [1900, 3400, 3998]
      ) +
      heading('两种做法的代价') +
      grid(
        [
          ['做法', '投入和时间', '仍需处理的风险'],
          ['在本期增加提醒', '配置半天，夜班补测一次', '须先取得值班手机的通知权限'],
          ['暂沿用交班本提醒', '不增加本期配置工作', '值班长仍需手工核对时间']
        ],
        [2400, 3100, 3798]
      ) +
      p(
        'Normal',
        '申请人建议先由一家门店试用。若夜班收不到通知，由当班人员按原流程核对工单，再决定是否推广。'
      ) +
      heading('审批记录') +
      grid(
        [
          ['当前状态', '有权决定人', '决定与生效条件'],
          ['待评估', '[审批人]', '[决定、日期及批准范围]']
        ],
        [2000, 2500, 4798]
      ) +
      note('执行负责人　[姓名]　　批准后更新　[实施计划版本、验收清单]　　决议记录　[位置]')
  },
  'project-acceptance': {
    colors: ['355B49', 'E9F0E8'],
    body: () =>
      p('Title', '项目验收交接单') +
      projectInfo('验收日期　[日期]　·　交付版本　[版本]') +
      section(
        '本次接收什么',
        '两家门店的报修入口、十张试点工单和交班说明一并移交给区域运营。夜班提醒仍是单独的变更申请，本次按原约定验收。'
      ) +
      heading('逐项查验') +
      grid(
        [
          ['交付物', '接收标准', '核对位置', '结果'],
          ['报修入口', '两店值班手机均能提交', '[试报记录]', '[待核验]'],
          ['十张工单', '逐单查到报修人、设备与接单人', '[工单清册]', '[待核验]'],
          ['交班记录', '每张未结单都有下次跟进时间', '[两店交班本]', '[待核验]']
        ],
        [1900, 3700, 2098, 1600]
      ) +
      heading('资料与权限交接') +
      grid(
        [
          ['接收内容', '交出人 → 接收人', '回执'],
          ['工单清册、表单维护说明', '[项目负责人] → [运营专员]', '[位置、版本]'],
          ['值班长填报权、运营查看权', '[管理员] → [角色负责人]', '[授权记录编号]']
        ],
        [3200, 3700, 2398]
      ) +
      section(
        '遗留事项与复验',
        '[遗留工单号或问题] 由 [责任人] 在 [日期] 前补齐。接收人查看 [复验依据] 后登记关闭日期。'
      ) +
      heading('接收意见') +
      p('Normal', '结论　[待接收方确认]　　条件或理由　[说明]') +
      note('提交人　[签名与日期]　　接收人　[签名与日期]　　验收依据　[立项书及批准变更]')
  }
};

export const PROJECT_TEMPLATE_NAMES = Object.keys(projects);
export function projectWord(kind) {
  const project = projects[kind];
  if (!project) throw new Error(`Unknown project template: ${kind}`);
  return pack(project.body(), styles(...project.colors), false, numbering);
}
