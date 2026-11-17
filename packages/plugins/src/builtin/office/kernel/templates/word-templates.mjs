/** Shipped Word assets. Uses the same OPC writer as the Office kernel. */
import { zipFromParts } from '../dist/index.js';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const enc = new TextEncoder();
const esc = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const mm = (n) => Math.round((n * 1440) / 25.4);
const fonts = (name) =>
  `<w:rFonts w:ascii="${name}" w:hAnsi="${name}" w:eastAsia="${name}" w:cs="${name}" w:hint="eastAsia"/>`;
const run = (text, props = '') =>
  `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${String(text)
    .split('\n')
    .map((line) => `<w:t xml:space="preserve">${esc(line)}</w:t>`)
    .join('<w:br/>')}</w:r>`;
const p = (style, text, props = '') =>
  `<w:p><w:pPr><w:pStyle w:val="${style}"/>${props}</w:pPr>${run(text)}</w:p>`;
const blank = (height) =>
  p('Spacer', '', `<w:spacing w:before="0" w:after="0" w:line="${height}" w:lineRule="exact"/>`);
const page = (style, text) => p(style, text, '<w:pageBreakBefore/>');
const style = (id, name, font, size, para = '', extra = '') =>
  `<w:style w:type="paragraph" w:styleId="${id}"${id === 'Normal' ? ' w:default="1"' : ''}><w:name w:val="${name}"/>${id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/>'}<w:pPr>${para}</w:pPr><w:rPr>${fonts(font)}<w:sz w:val="${size * 2}"/><w:szCs w:val="${size * 2}"/>${extra}</w:rPr></w:style>`;
const noIndent = '<w:ind w:left="0" w:right="0" w:firstLine="0"/>';
const spacing = (line, before = 0, after = 0) =>
  `<w:spacing w:before="${before}" w:after="${after}" w:line="${line}" w:lineRule="exact"/>`;
const border = (edge, color, size = 8, space = 0) =>
  `<w:${edge} w:val="single" w:sz="${size}" w:space="${space}" w:color="${color}"/>`;

function numbering() {
  return `<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="multilevel"/>${['%1、', '（%2）', '%3.', '（%4）'].map((text, level) => `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${level < 2 ? 'chineseCounting' : 'decimal'}"/><w:lvlText w:val="${text}"/><w:suff w:val="nothing"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="0" w:firstLine="640"/></w:pPr><w:rPr>${fonts(['黑体', '楷体', '仿宋', '仿宋'][level])}<w:sz w:val="32"/></w:rPr></w:lvl>`).join('')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
}

function officialStyles() {
  const heading = '<w:keepNext/><w:keepLines/>';
  return (
    `<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr>${fonts('仿宋')}<w:sz w:val="32"/><w:color w:val="000000"/></w:rPr></w:rPrDefault></w:docDefaults>` +
    style(
      'Normal',
      '正文',
      '仿宋',
      16,
      spacing(580) + '<w:ind w:firstLine="640"/><w:jc w:val="both"/><w:widowControl w:val="0"/>'
    ) +
    style('Spacer', '留白', '仿宋', 1, noIndent) +
    style(
      'Letterhead',
      '发文机关标志',
      '方正小标宋简体',
      32,
      noIndent + spacing(760) + '<w:jc w:val="center"/>' + heading,
      '<w:color w:val="FF0000"/>'
    ) +
    style(
      'DocumentNumber',
      '发文字号',
      '仿宋',
      16,
      noIndent +
        spacing(580, 1160) +
        '<w:jc w:val="center"/><w:pBdr>' +
        border('bottom', 'FF0000', 8, 11) +
        '</w:pBdr>' +
        heading
    ) +
    style(
      'Title',
      '公文标题',
      '方正小标宋简体',
      22,
      noIndent + spacing(640, 1160) + '<w:jc w:val="center"/>' + heading
    ) +
    style('Recipient', '主送机关', '仿宋', 16, noIndent + spacing(580, 580) + heading) +
    style('Heading1', '一级标题', '黑体', 16, heading) +
    style('Heading2', '二级标题', '楷体', 16, heading) +
    style('Heading3', '三级标题', '仿宋', 16, heading) +
    [0, 1, 2, 3]
      .map((level) =>
        style(
          `List${level + 1}`,
          `${level + 1}级序号`,
          ['黑体', '楷体', '仿宋', '仿宋'][level],
          16,
          heading + `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="1"/></w:numPr>`
        )
      )
      .join('') +
    style(
      'Signature',
      '发文机关署名',
      '仿宋',
      16,
      noIndent + '<w:ind w:right="1280"/><w:jc w:val="right"/>' + spacing(580, 580) + heading
    ) +
    style(
      'Date',
      '成文日期',
      '仿宋',
      16,
      noIndent + '<w:ind w:right="1280"/><w:jc w:val="right"/>'
    ) +
    style(
      'Attachment',
      '附件说明',
      '仿宋',
      16,
      spacing(580, 580) + '<w:ind w:left="1600" w:hanging="960"/>'
    ) +
    style(
      'Imprint',
      '版记',
      '仿宋',
      14,
      noIndent + spacing(440) + '<w:ind w:left="280" w:right="280"/>'
    ) +
    style('PageNumber', '页码', '宋体', 14, noIndent + spacing(280)) +
    '</w:styles>'
  );
}

function footer(even, official) {
  const rp = fonts(official ? '宋体' : 'Arial') + `<w:sz w:val="${official ? 28 : 20}"/>`;
  return `<w:ftr xmlns:w="${W}"><w:p><w:pPr><w:pStyle w:val="PageNumber"/><w:jc w:val="${even ? 'left' : 'right'}"/><w:ind w:left="280" w:right="280"/>${spacing(280)}</w:pPr>${run(official ? '— ' : '', rp)}<w:r><w:rPr>${rp}</w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${run(even ? '2' : '1', rp)}<w:r><w:fldChar w:fldCharType="end"/></w:r>${run(official ? ' —' : '', rp)}</w:p></w:ftr>`;
}

function pack(body, styles, official, listNumbering = numbering(), brandHeaders = false) {
  const parts = {
    'word/document.xml': `<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${body}<w:sectPr>${brandHeaders ? '<w:headerReference w:type="default" r:id="rIdHeader"/><w:headerReference w:type="even" r:id="rIdEvenHeader"/>' : ''}<w:footerReference w:type="default" r:id="rIdFooter"/><w:footerReference w:type="even" r:id="rIdEven"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="${mm(official ? 37 : 24)}" w:right="${mm(official ? 26 : 23)}" w:bottom="${mm(official ? 35 : 22)}" w:left="${mm(official ? 28 : 23)}" w:header="${brandHeaders ? mm(6) : 0}" w:footer="${mm(official ? 25.5 : 12)}" w:gutter="0"/>${official ? '<w:docGrid w:type="linesAndChars" w:linePitch="580" w:charSpace="0"/>' : ''}</w:sectPr></w:body></w:document>`,
    'word/styles.xml': styles,
    'word/numbering.xml': listNumbering,
    'word/settings.xml': `<w:settings xmlns:w="${W}"><w:evenAndOddHeaders/><w:defaultTabStop w:val="640"/><w:updateFields w:val="true"/></w:settings>`,
    'word/footer1.xml': footer(false, official),
    'word/footer2.xml': footer(true, official)
  };
  const types = {
    document: 'document.main',
    styles: 'styles',
    numbering: 'numbering',
    settings: 'settings',
    footer1: 'footer',
    footer2: 'footer'
  };
  if (brandHeaders) {
    for (const name of ['header1', 'header3']) {
      parts[`word/${name}.xml`] =
        `<w:hdr xmlns:w="${W}"><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:p></w:hdr>`;
      types[name] = 'header';
    }
  }
  parts['[Content_Types].xml'] =
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${Object.entries(
      types
    )
      .map(
        ([name, type]) =>
          `<Override PartName="/word/${name}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml"/>`
      )
      .join('')}</Types>`;
  parts['_rels/.rels'] =
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`;
  parts['word/_rels/document.xml.rels'] =
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${[
      ['Styles', 'styles', 'styles'],
      ['Numbering', 'numbering', 'numbering'],
      ['Settings', 'settings', 'settings'],
      ['Footer', 'footer', 'footer1'],
      ['Even', 'footer', 'footer2'],
      ...(brandHeaders
        ? [
            ['Header', 'header', 'header1'],
            ['EvenHeader', 'header', 'header3']
          ]
        : [])
    ]
      .map(
        ([id, type, target]) =>
          `<Relationship Id="rId${id}" Type="${R}/${type}" Target="${target}.xml"/>`
      )
      .join('')}</Relationships>`;
  return zipFromParts(
    Object.fromEntries(
      Object.entries(parts).map(([name, value]) => [name, enc.encode(XML + value)])
    )
  );
}

/** Floating last-page imprint; its bottom is anchored to the text area's bottom. */
function imprint() {
  return `<w:tbl><w:tblPr><w:tblpPr w:leftFromText="0" w:rightFromText="0" w:topFromText="160" w:bottomFromText="0" w:vertAnchor="margin" w:horzAnchor="margin" w:tblpX="0" w:tblpYSpec="bottom"/><w:tblW w:w="8844" w:type="dxa"/><w:tblBorders>${border('top', '000000', 8)}${border('bottom', '000000', 8)}</w:tblBorders><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="4422"/><w:gridCol w:w="4422"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="8844" w:type="dxa"/><w:gridSpan w:val="2"/></w:tcPr>${p('Imprint', '抄送：[抄送机关]。')}</w:tc></w:tr><w:tr><w:tc><w:tcPr><w:tcW w:w="4422" w:type="dxa"/><w:tcBorders>${border('top', '000000', 6)}</w:tcBorders></w:tcPr>${p('Imprint', '[印发机关]')}</w:tc><w:tc><w:tcPr><w:tcW w:w="4422" w:type="dxa"/><w:tcBorders>${border('top', '000000', 6)}</w:tcBorders></w:tcPr>${p('Imprint', '[年]年[月]月[日]日印发', '<w:jc w:val="right"/>')}</w:tc></w:tr></w:tbl>${blank(20)}`;
}

export function officialDocument(kind) {
  const specs = {
    notice: {
      title: '关于报送[材料名称]的通知',
      intro: '为做好[工作名称]，请各单位报送[统计时段]的有关材料。具体安排如下。',
      sections: [
        [
          '报送内容',
          '请逐项核对[清单名称]，列明已完成事项、尚未办结事项及责任人。数据统计截至[日期]。'
        ],
        [
          '报送时间和方式',
          '请于[日期、时间]前将[材料及文件格式]交至[接收部门或系统入口]，并注明单位名称和联系人。'
        ],
        [
          '材料核对',
          '[牵头部门]负责汇总。需补正材料的，请联系[联系人及电话]，并在原清单中标记修订处。'
        ]
      ],
      close: ''
    },
    request: {
      title: '关于申请[项目名称]经费的请示',
      intro: '为完成[任务名称]，我单位拟安排[具体工作]。现就所需经费请示如下。',
      sections: [
        ['支出缘由', '[触发事项]已影响[服务对象或工作进度]。按[工作安排]，最迟须于[日期]前完成。'],
        ['费用测算', '依据[测算记录]，按[单价]元、[数量]计，预计支出[总金额]元。'],
        ['请示事项', '请批准从[经费来源]列支上述费用，支出上限为[申请金额]元，限用于[用途]。']
      ],
      close: '妥否，请批示。'
    },
    report: {
      title: '关于[工作名称]办理进展的报告',
      intro: '按照[工作安排]，我单位对[事项范围]逐一核对。现将截至[统计日期]的办理情况报告如下。',
      sections: [
        [
          '办理情况',
          '本期登记[总数]件，其中已办结[办结数]件、办理中[在办数]件。数据取自[台账名称及版本]。'
        ],
        [
          '未结事项',
          '尚未办结的[事项名称]主要涉及[单位或对象]。目前已完成[进展]，仍待[所缺材料或条件]。'
        ],
        [
          '后续安排',
          '[责任单位]将于[期限]前完成[具体处理]，由[复核单位]核验结果，并于[日期]报送更新后的台账。'
        ]
      ],
      close: '特此报告。'
    }
  };
  const spec = specs[kind];
  let number = p('DocumentNumber', '[机关代字]〔[年份]〕[序号]号');
  if (kind !== 'notice')
    number = `<w:p><w:pPr><w:pStyle w:val="DocumentNumber"/><w:jc w:val="left"/><w:ind w:left="320" w:right="320"/><w:tabs><w:tab w:val="right" w:pos="8204"/></w:tabs></w:pPr>${run('[机关代字]〔[年份]〕[序号]号')}<w:r><w:tab/></w:r>${run('签发人：')}${run('[姓名]', fonts('楷体'))}</w:p>`;
  const body =
    blank(mm(35)) +
    p('Letterhead', '[发文机关]文件') +
    number +
    p('Title', spec.title) +
    p('Recipient', '[主送机关]：') +
    p('Normal', spec.intro) +
    spec.sections
      .map(
        ([title, text], index) =>
          p('List1', title) +
          p('Normal', text, index === spec.sections.length - 1 ? '<w:keepNext/><w:keepLines/>' : '')
      )
      .join('') +
    (spec.close ? p('Normal', spec.close, '<w:keepNext/>') : '') +
    p('Signature', '[发文机关署名]') +
    p('Date', '[成文日期]') +
    imprint();
  return pack(body, officialStyles(), true);
}

function reportStyles() {
  return (
    `<w:styles xmlns:w="${W}">` +
    style(
      'Normal',
      '正文',
      '宋体',
      12,
      spacing(440, 0, 160) + '<w:jc w:val="both"/>',
      '<w:color w:val="243449"/>'
    ) +
    style('Spacer', '留白', '宋体', 1) +
    style(
      'Title',
      '报告标题',
      '黑体',
      30,
      spacing(900, 0, 360) + '<w:jc w:val="left"/><w:keepNext/>',
      '<w:color w:val="193C48"/>'
    ) +
    style('Subtitle', '报告信息', '宋体', 13, spacing(480, 0, 220)) +
    style(
      'Heading1',
      '章节标题',
      '黑体',
      21,
      spacing(620, 0, 300) + '<w:keepNext/>',
      '<w:color w:val="193C48"/>'
    ) +
    style(
      'Heading2',
      '小节标题',
      '黑体',
      14,
      spacing(460, 220, 160) + '<w:keepNext/>',
      '<w:color w:val="855032"/>'
    ) +
    style(
      'Caption',
      '来源与口径',
      '宋体',
      10,
      spacing(320, 120, 160),
      '<w:color w:val="52677C"/>'
    ) +
    style('TableText', '表格正文', '宋体', 11, spacing(340, 100, 100)) +
    style('PageNumber', '页码', 'Arial', 10, spacing(280)) +
    '</w:styles>'
  );
}

function table(rows, widths, header = true) {
  return `<w:tbl><w:tblPr><w:tblW w:w="9298" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders>${border('bottom', 'CED5DC', 4)}${border('insideH', 'CED5DC', 4)}</w:tblBorders><w:tblCellMar><w:top w:w="100" w:type="dxa"/><w:bottom w:w="100" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${rows.map((row, i) => `<w:tr><w:trPr><w:cantSplit/>${header && i === 0 ? '<w:tblHeader/>' : ''}</w:trPr>${row.map((text, j) => `<w:tc><w:tcPr><w:tcW w:w="${widths[j]}" w:type="dxa"/><w:shd w:fill="${header && i === 0 ? '193C48' : i % 2 ? 'EAF1F0' : 'FFFFFF'}"/></w:tcPr><w:p><w:pPr><w:pStyle w:val="TableText"/></w:pPr>${run(text, header && i === 0 ? '<w:color w:val="FFFFFF"/><w:b/>' : '')}</w:p></w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;
}

export function specialReportWord() {
  const body =
    p('Subtitle', '[示例稿]　项目办　·　一期进度评审') +
    p('Title', '社区照明改造\n专项工作进展报告') +
    p(
      'Normal',
      '截至 11 月 14 日 18:00，三处公共步道已有 108 盏灯完成安装并通过夜间点亮检查。剩余 12 盏都在临街作业面。下一步需要物业确认两晚的施工时段。'
    ) +
    p('Heading2', '本次会议要定的事') +
    p(
      'Normal',
      '请物业组在 11 月 16 日 17:00 前答复，河畔、南街能否于 11 月 18 日和 19 日晚进场。项目办收到确认后再排班。'
    ) +
    table(
      [
        ['报告周期', '11 月 1 日至 14 日'],
        ['报送对象', '[评审会议或接收单位]'],
        ['编制与复核', '[汇报人]　／　[复核人]'],
        ['资料版本', '[工单清册版本及统计时点]']
      ],
      [2350, 6948],
      false
    ) +
    page('Heading1', '一期完成了多少') +
    p(
      'Normal',
      '本期计划更换 120 盏步道灯，三个片区各 40 盏。北苑已经完成，河畔还差 4 盏，南街还差 8 盏。'
    ) +
    table(
      [
        ['片区', '计划（盏）', '完成（盏）', '未完成（盏）'],
        ['北苑', '40', '40', '0'],
        ['河畔', '40', '36', '4'],
        ['南街', '40', '32', '8'],
        ['合计', '120', '108', '12']
      ],
      [2498, 2200, 2200, 2400]
    ) +
    p('Heading2', '哪些灯可以计入完成') +
    p(
      'Normal',
      '施工组安装完毕后，由巡检组在夜间现场点亮。灯位编号、安装记录和点亮记录三项齐全，才在台账中计为完成。同一灯位返工只计一次。'
    ) +
    p('Caption', '数据截至 11 月 14 日 18:00。台账　[名称与版本]　　夜检记录　[记录位置]') +
    page('Heading1', '剩余灯位在哪里') +
    p(
      'Normal',
      '河畔和南街各剩一处临街作业面。白天行人进出频繁，养护组需要先划出通行路线，再进场更换灯具。'
    ) +
    table(
      [
        ['作业面', '余量', '进场前要确认', '牵头'],
        ['河畔临街步道', '4 盏', '灯位清单与临时绕行点', '养护组'],
        ['南街临街步道', '8 盏', '作业边界与沿街出入口', '养护组'],
        ['两处共同事项', '2 个时段', '物业公告、现场联系人', '物业组']
      ],
      [2300, 1550, 3570, 1878]
    ) +
    p('Heading2', '作业面怎样交接') +
    p(
      'Normal',
      '物业组先确认公告覆盖沿街住户和商户，再把现场联系人交给带班人。养护组到场后逐一核对灯位。若当天无法封闭通道，班组记录未进场灯位并通知项目办改期。'
    ) +
    p('Caption', '现场核对　[带班人]　　灯位清单　[图纸或清单版本]') +
    page('Heading1', '两晚施工怎样安排') +
    table(
      [
        ['节点', '负责方', '约定的交付物'],
        ['11 月 16 日 17:00 前', '物业组', '书面确认两晚时段及现场联系人'],
        ['11 月 18 日 20:00—22:00', '养护组', '按已确认时段进场，交当晚施工单'],
        ['11 月 19 日 20:00—22:00', '养护组', '完成余下灯位，提交补装清单'],
        ['11 月 20 日', '巡检组', '提交逐灯复验记录，退回不合格项']
      ],
      [2900, 1700, 4698]
    ) +
    p('Heading2', '会后需要的材料') +
    p(
      'Normal',
      '每晚收工时，养护组将灯位编号、安装情况及未装原因交给巡检组。物业组收到次日作业面变动后更新现场公告。项目办在两晚作业结束后汇总剩余量。'
    ) +
    p('Caption', '排班联系人　[姓名]　　公告版本　[位置]　　施工单　[位置]') +
    page('Heading1', '哪些情况会推迟完工') +
    p('Normal', '当前排期取决于物业确认进场窗口。项目办在发出排班前核对以下事项。') +
    table(
      [
        ['触发条件', '受影响环节', '谁来处理'],
        [
          '16 日 17:00 前未拿到确认',
          '两个作业面都无法按计划排班',
          '物业组询问替代时段，项目办更新通知'
        ],
        ['到场后通道仍有人员进出', '当晚部分灯位可能无法施工', '带班人暂停该作业面，通知物业引导'],
        ['换装后的灯具夜检未亮', '当盏仍计入待办', '巡检组登记灯位，养护组排查后再约复验']
      ],
      [2700, 3000, 3598]
    ) +
    p('Heading2', '需要会议确认') +
    p(
      'Normal',
      '建议保留 18 日、19 日两晚各两小时。若只能安排一晚，请物业组补报第二个可用日期，养护组据此重新核对能覆盖的灯位。'
    ) +
    p('Caption', '会议意见　[待确认]　　确认人及日期　[姓名、日期]') +
    page('Heading1', '复验和移交') +
    p(
      'Normal',
      '11 月 20 日由巡检组按灯位复验。项目办用复验结果更新三片区汇总数，再将台账交给日常养护人员。'
    ) +
    table(
      [
        ['交付材料', '交出方', '接收方', '接收凭据'],
        ['分片区施工清单', '养护组', '巡检组', '[逐灯安装记录]'],
        ['夜间复验单', '巡检组', '项目办', '[灯位编号与结果]'],
        ['未结事项及排班', '项目办', '养护组', '[未结项责任与期限]'],
        ['更新后的照明台账', '项目办', '日常养护人员', '[接收人及日期]']
      ],
      [2600, 1800, 2200, 2698]
    ) +
    p('Heading2', '归档材料') +
    p(
      'Normal',
      '随报告归档三份底表：一期灯位清册、夜间点亮检查表、物业反馈与排班记录。汇总表中的每盏灯都应能从底表查到。'
    ) +
    p('Caption', '归档位置　[项目目录]　　最终版本　[版本号]　　移交状态　[待接收方确认]');
  return pack(body, reportStyles(), false);
}

// Shared OPC and typography primitives for shipped Word assets.
export { W, p, page, style, noIndent, spacing, pack, table };
