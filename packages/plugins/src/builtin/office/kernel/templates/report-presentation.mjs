export const specialReport = {
  theme: 'studio',
  colors: {
    ink: '382631',
    accent: '943D49',
    muted: '6B5A60',
    paper: 'FBF5EA',
    rule: 'DBCBB8',
    cover: 'F1E1C5',
    coverInk: '382631',
    chartReference: 'AD987C'
  },
  title: '订单多了，毛利为什么少了？',
  subtitle: '折页印务 · 第三季度经营复盘',
  byline: '2026 年第三季度　／　经营会',
  photos: { bindery: { filename: 'special-report.jpg', aspect: 1 } },
  cover: ({ title, subtitle, credit, photo }) =>
    title(471, 156, 455, 198, 49, ['订单多了，', '毛利为什么少了？']) +
    photo('布面样本册的装帧细节', 'bindery', 0, 0, 425, 540) +
    subtitle(473, 78, 434, 50, 21) +
    credit(473, 450, 437),
  pages: [
    {
      title: '多交了十笔订单，毛利少了六万元',
      layout: 'data',
      content: ({ text, colors, note }) =>
        text('Body 两季毛利额', 54, 128, 850, 108, '66 万 → 60 万', 75, {
          bold: true,
          color: colors.accent,
          placeholder: 'body'
        }) +
        text('每笔订单的收入', 56, 277, 397, 146, [
          { text: '每单收入持平', size: 25, bold: true },
          {
            text: '签收工单从 80 笔增至 90 笔。两季的平均订单收入都是 2.5 万元。',
            size: 21,
            before: 13
          }
        ]) +
        text('每笔订单的毛利', 508, 277, 394, 146, [
          { text: '每单留下的钱少了', size: 25, bold: true },
          {
            text: '平均毛利从 8,250 元降至约 6,667 元。这个季度，哪类订单拉低了毛利？',
            size: 21,
            before: 13
          }
        ]) +
        note('折页印务按签收日归集工单。上季为第二季度，本季为第三季度。')
    },
    {
      title: '把两季的订单按报价类型摊开',
      layout: 'data',
      content: ({ lead, table, note }) =>
        lead('单位为万元。每单按合同主报价只计一次。') +
        table(
          '分合同报价类型的季度收入与毛利',
          54,
          160,
          [192, 165, 165, 165, 165],
          [
            ['合同报价类型', '上季收入', '本季收入', '上季毛利', '本季毛利'],
            ['标准印制', '120', '120', '45', '42'],
            ['定制装帧', '60', '75', '18', '15'],
            ['加急专单', '20', '30', '3', '3'],
            ['合计', '200', '225', '66', '60']
          ],
          52
        ) +
        note('收入不含税。工单成本含材料、直接人工、外协和交付运费。房租及行政费用在毛利之后列支。')
    },
    {
      title: '定制装帧多做了十五万元生意',
      layout: 'data',
      content: ({ text, colors, note }) =>
        text(
          'Body 定制装帧毛利率',
          649,
          144,
          258,
          214,
          [
            { text: '30% → 20%', size: 38, bold: true, color: colors.accent },
            {
              text: '定制装帧毛利少了 3 万元。标准印制也少了 3 万元，两项合计就是本季的降额。',
              size: 20,
              before: 17
            }
          ],
          20,
          { placeholder: 'body' }
        ) +
        text('加急专单贡献', 649, 362, 258, 80, '加急专单两季各赚 3 万元，毛利额持平。', 20, {
          bold: true
        }) +
        note('整季毛利率从 33.0% 降到 26.7%，约低 6.3 个百分点。按各季总毛利除以总收入计算。')
    },
    {
      title: '翻开一笔定制单的毛利底稿',
      layout: 'case-study',
      content: ({ lead, text, table, colors, note }) =>
        lead('秋季面料样本册　／　500 册　／　布面烫印　／　完工签收') +
        table(
          '样本册工单成本明细（元）',
          54,
          160,
          [194, 106, 106, 183],
          [
            ['成本项目（元）', '报价预估', '完工实记', '工单记录'],
            ['纸张、印刷和装帧', '12,600', '12,600', '领料单、工时单'],
            ['打样', '600', '1,500', '追加一轮色样'],
            ['外协插单', '0', '800', '烫印厂插单费'],
            ['交付运费', '300', '700', '改为两批交货'],
            ['工单成本', '13,500', '15,600', '完工结算']
          ],
          46
        ) +
        text('订单结算', 680, 171, 239, 253, [
          { text: '实结毛利', size: 19, color: colors.muted },
          { text: '2,400 元', size: 43, color: colors.accent, bold: true, before: 6 },
          {
            text: '签约及实收均为 18,000 元。原估毛利 4,500 元，实际少了 2,100 元。',
            size: 20,
            before: 22
          }
        ]) +
        note('本单以定制装帧签约。中途产生的外协插单费仍归本单，季度报表不改列加急专单。')
    },
    {
      title: '还有两笔账要查',
      layout: 'columns',
      content: ({ text, colors, note }) =>
        text(
          'Body 定制单复核',
          54,
          145,
          392,
          277,
          [
            { text: '定制单的变更，有多少收了钱？', size: 27, bold: true, color: colors.accent },
            {
              text: '样本册追加了 2,100 元成本，合同价未变。这一单已经核对，整季有多普遍还要查。',
              size: 20,
              before: 20
            },
            {
              text: '跟单主管对照本季定制工单、客户变更确认和补价记录，列出已收与未收的金额。',
              size: 19,
              before: 15
            }
          ],
          20,
          { placeholder: 'body' }
        ) +
        text('标准单复核', 512, 145, 388, 277, [
          { text: '标准单收入没变，成本涨在哪？', size: 27, bold: true, color: colors.accent },
          { text: '两季收入都是 120 万元，工单成本从 75 万元升至 78 万元。', size: 20, before: 20 },
          {
            text: '生产主管按相同纸型、印数和装订方式配对，比对纸耗、工时及外协单价。',
            size: 19,
            before: 15
          }
        ]) +
        note('财务在下周经营会上分别带回两份核对表，同类工单不足的项目单独列出。')
    },
    {
      title: '下一份报价，让客户先选清楚',
      layout: 'exhibit',
      content: ({ lead, text, table, colors, note }) =>
        lead('样本册报价附页　／　基础价 18,000 元，含一轮打样和一次送货。') +
        table(
          '开工前可选择的报价条款',
          54,
          164,
          [166, 153, 266],
          [
            ['变更项目', '另行报价', '客户确认后执行'],
            ['追加色样', '1,200 元／轮', '再做一轮实物色样'],
            ['指定加急烫印', '1,000 元／次', '外协厂确认插单时段'],
            ['分批交付', '500 元／批', '增加一次同城送货']
          ],
          59
        ) +
        text('试算金额', 675, 178, 232, 238, [
          { text: '三项各选一次', size: 20, color: colors.muted },
          { text: '20,700 元', size: 37, bold: true, before: 9, color: colors.accent },
          { text: '客户按原工艺、原批次交货，仍按 18,000 元签单。', size: 20, before: 24 }
        ]) +
        note('本页为试行报价示例，金额不含税。每单按工艺核价，变更项目由跟单员留存客户回签。')
    },
    {
      title: '要不要把基础价一起上调？',
      layout: 'comparison',
      content: ({ text, colors }) =>
        text(
          'Body 逐项报价方案',
          54,
          146,
          395,
          293,
          [
            { text: '建议试行', size: 17, color: colors.accent },
            { text: '基础价照旧，变更单列', size: 28, bold: true, before: 9 },
            {
              text: '常规订单照原价走。多打一轮样、要求插单或分批发货，由客户逐项确认。',
              size: 21,
              before: 20
            },
            {
              text: '代价是多一次确认。跟单员须在安排生产前取得回签。',
              size: 19,
              before: 15,
              color: colors.muted
            }
          ],
          20,
          { placeholder: 'body' }
        ) +
        text('整体上调方案', 516, 146, 390, 293, [
          { text: '备选方案', size: 17, color: colors.muted },
          { text: '定制基础价统一上调 8%', size: 27, bold: true, before: 9 },
          {
            text: '样本册统一报 19,440 元，销售少一道手续。没有变更的客户也要多付 1,440 元。',
            size: 21,
            before: 20
          },
          {
            text: '报价发出前更简单，生产中途改工艺的费用仍需有人核对。',
            size: 19,
            before: 15,
            color: colors.muted
          }
        ])
    },
    {
      title: '四周后，凭什么留下这套报法？',
      layout: 'decision',
      content: ({ text, colors, note }) =>
        text(
          'Body 签约率暂停线',
          54,
          139,
          393,
          275,
          [
            { text: '先看客户肯不肯签', size: 26, bold: true },
            { text: '低 15 个百分点', size: 34, bold: true, color: colors.accent, before: 21 },
            {
              text: '每份报价发出满七天后计入分母。试行期与此前四周各满 8 份，七天内签约率落后达这条线，立即停发新版并回访。',
              size: 20,
              before: 18
            }
          ],
          20,
          { placeholder: 'body' }
        ) +
        text('已交订单毛利门槛', 516, 139, 391, 275, [
          { text: '再看交货后赚多少', size: 26, bold: true },
          { text: '毛利率至少 23%', size: 34, bold: true, color: colors.accent, before: 21 },
          {
            text: '至少 5 笔试单签收后，用合计毛利除以合计收入。达标且签约率未触及暂停线，经营会再决定是否沿用。',
            size: 20,
            before: 18
          }
        ]) +
        note('只统计新发的定制装帧报价。四周结束时样本不足，先恢复原报价，已接试单结清后再议。')
    },
    {
      title: '本次经营会请定一件事',
      layout: 'end',
      dark: true,
      content: ({ text, colors }) =>
        text('Body 试行授权', 54, 148, 845, 115, '批准四周报价试行', 56, {
          color: colors.white,
          bold: true,
          placeholder: 'body'
        }) +
        text(
          '试行范围',
          57,
          285,
          411,
          147,
          [
            { text: '10 月 12 日 — 11 月 8 日', size: 25, bold: true },
            {
              text: '仅新发的定制装帧报价。已签合同照常履约，标准印制与加急专单沿用现价。',
              size: 21,
              before: 14
            }
          ],
          20,
          { color: colors.white }
        ) +
        text(
          '执行与复盘',
          525,
          285,
          378,
          147,
          [
            { text: '11 月 9 日回来对账', size: 25, bold: true },
            {
              text: '销售主管登记报价和签约结果，生产主管留存变更，财务带上毛利底稿。',
              size: 21,
              before: 14
            }
          ],
          20,
          { color: colors.white }
        )
    }
  ],
  chart: {
    title: '各报价类型的毛利率（%）',
    categories: ['标准印制', '定制装帧', '加急专单'],
    series: [
      { name: '上季', values: [37.5, 30, 15] },
      { name: '本季', values: [35, 20, 10] }
    ]
  }
};
