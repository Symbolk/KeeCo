/** A bakery and its designer choose which carton to sample before the first print run. */
export const pitch = {
  theme: 'studio',
  colors: {
    ink: '392A24',
    accent: '9E4C33',
    muted: '6E593D',
    paper: 'FBF5E9',
    rule: 'D9C8AF',
    cover: 'F1DEBE',
    coverInk: '392A24',
    chartReference: 'BE9773'
  },
  title: '秋日点心礼盒',
  subtitle: '首批包装选稿',
  byline: '杏里烘焙　·　9 月 2 日',
  photos: {
    pastries: { filename: 'pitch-pastries.jpg', aspect: 4 / 3 },
    optionA: { filename: 'pitch.jpg', aspect: 4 / 3 },
    optionB: { filename: 'pitch-ticket.jpg', aspect: 4 / 3 }
  },
  cover: ({ title, subtitle, credit, photo }) =>
    title(52, 170, 320, 145, 51, ['秋日点心', '礼盒']) +
    photo('秋果插画礼盒打样效果', 'optionA', 373, 62, 545, 409) +
    subtitle(54, 98, 290, 45, 21) +
    credit(54, 429, 305),
  pages: [
    {
      title: '柜台上只摆一盒',
      layout: 'bullets',
      content: ({ text, photo, colors }) =>
        photo('从左上顺时针摆放的四枚秋日点心', 'pastries', 54, 115, 403, 302) +
        text(
          'Body 礼盒内容',
          54,
          428,
          403,
          71,
          [
            { text: '栗子酥、核桃酥、桂花糕、杏仁饼', size: 18, bold: true, color: colors.accent },
            { text: '从左上起，顺时针各一枚。', size: 15, before: 3 }
          ],
          17,
          { placeholder: 'body' }
        ) +
        text(
          '门店陈列与送礼',
          512,
          169,
          382,
          258,
          [
            { text: '客人不用拆盒也能挑', size: 25, bold: true },
            { text: '首批 300 套在门店柜台销售。盒盖朝上陈列，四款点心各一枚。', before: 15 },
            { text: '店员希望能直接指出口味。买去送人的客人，还想留个落款。', before: 14 }
          ],
          21
        )
    },
    {
      title: '两款盒样并排看',
      layout: 'bullets',
      content: ({ photo, text, colors }) =>
        photo('A 款秋果插画盒样', 'optionA', 54, 109, 384, 288) +
        photo('B 款烘焙票据盒样', 'optionB', 510, 109, 384, 288) +
        text(
          'Body 款式 A',
          54,
          409,
          395,
          114,
          [
            { text: 'A　秋果插画', size: 24, bold: true, color: colors.accent },
            { text: '暖白盒上印秋柿。打样时在盖边加一行口味名。', before: 5 }
          ],
          17,
          { placeholder: 'body' }
        ) +
        text(
          '款式 B',
          510,
          409,
          395,
          114,
          [
            { text: 'B　烘焙票据', size: 24, bold: true, color: colors.accent },
            { text: '深褐盒配专色票据腰封，翻面可写收礼人姓名。', before: 5 }
          ],
          17
        )
    },
    {
      title: '首批 300 套相差 720 元',
      layout: 'bullets',
      content: ({ text, note, colors }) =>
        text(
          'Body 生产报价',
          648,
          148,
          260,
          287,
          [
            { text: 'A　秋果插画', size: 19, bold: true, color: colors.accent },
            { text: '10.80 元／套', size: 31, bold: true, before: 4 },
            { text: '300 套共 3,240 元', size: 18, before: 4 },
            { text: 'B　烘焙票据', size: 19, bold: true, before: 23, color: colors.ink },
            { text: '13.20 元／套', size: 31, bold: true, before: 4 },
            { text: '300 套共 3,960 元', size: 18, before: 4 }
          ],
          18,
          { placeholder: 'body' }
        ) + note('两款按相同盒型和数量估价，均含内托与装配。打样和运费另计。')
    },
    {
      title: '拿到实样后一起看这三处',
      layout: 'bullets',
      content: ({ lead, table, note }) =>
        lead('9 月 5 日，设计师把样盒送到店里。店长备好四枚点心，现场试装。') +
        table(
          '打样交付与签样',
          54,
          174,
          [167, 270, 415],
          [
            ['核对项', '设计师带到门店', '现场怎么看'],
            ['柜台陈列', '所选款的彩样、纸张色样', '放进陈列位，核对四款口味和纸面颜色'],
            ['装盒取用', '带内托的折好盒样', '装入四枚独立袋装点心，检查盒盖和取放空间'],
            ['印刷交件', '展开图、刀模与用纸清单', '店长圈注修改处，设计师据此出锁版文件']
          ],
          65
        ) +
        note('品牌负责人签字后，设计师交付印刷 PDF 和刀模源文件。印厂按签样与锁版文件生产。')
    },
    {
      title: '建议先打秋果插画款',
      layout: 'end',
      dark: true,
      content: ({ text, colors }) =>
        text(
          'Body 选款理由',
          54,
          149,
          411,
          280,
          [
            { text: '先打 A 款', size: 42, bold: true },
            {
              text: '首批在柜台卖。秋柿插画从远处就能认出来。打样时把四款口味印上盖边，店员指给客人看就行。',
              before: 18
            },
            { text: '若这批改做团购送礼，选 B 款。腰封可以手写姓名，首批多花 720 元。', before: 15 }
          ],
          21,
          { color: colors.white, placeholder: 'body' }
        ) +
        text(
          '选稿与锁版',
          505,
          158,
          394,
          263,
          [
            { text: '9 月 2 日　选款', size: 23, bold: true },
            { text: '品牌负责人选 A 或 B，确认打样费后安排出样。', size: 19, before: 5 },
            { text: '9 月 8 日 16:00　锁版', size: 23, bold: true, before: 26 },
            { text: '确认实样、口味文字与报价后签字，印厂再排首批 300 套。', size: 19, before: 5 }
          ],
          20,
          { color: colors.white }
        )
    }
  ],
  chart: {
    title: '每套包装的生产费用（元）',
    categories: ['盒体和内托', '印刷与纸饰', '折盒装配'],
    series: [
      { name: 'A 秋果插画', values: [6.2, 3.4, 1.2] },
      { name: 'B 烘焙票据', values: [6.8, 4.6, 1.8] }
    ]
  }
};
