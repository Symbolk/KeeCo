/** A release review for the waitlist of a single city concert. */
export const weekly = {
  theme: 'briefing',
  colors: {
    ink: '173C39',
    accent: '086956',
    muted: '4A635D',
    paper: 'FAF8EF',
    rule: 'C6D4C9',
    cover: '123C39',
    coverInk: 'FFF9E9',
    chartReference: '95ACA4'
  },
  title: '候补席，周四开放吗？',
  subtitle: '河岸爵士夜 · 报名系统发布周会',
  byline: '票务产品组　·　周二',
  photos: { seat: { filename: 'weekly.jpg', aspect: 1 } },
  cover: ({ title, subtitle, credit, photo }) =>
    title(48, 161, 366, 162, 53, ['候补席，', '周四开放吗？']) +
    photo('音乐厅中的空座位', 'seat', 430, 0, 530, 540) +
    subtitle(50, 72, 365, 60, 19) +
    credit(50, 456, 366),
  pages: [
    {
      title: '一张退票，两个人都收到了报名码',
      layout: 'agenda',
      content: ({ text, colors }) =>
        text(
          'Body 退票时',
          54,
          150,
          392,
          305,
          [
            { text: '19:30', size: 49, bold: true, color: colors.accent },
            { text: '17 号先收到通知', size: 25, bold: true, before: 13 },
            {
              text: '河岸爵士夜退回一个座位。17 号收到短信，名额保留 15 分钟，确认链接在 19:45 到期。',
              before: 18
            }
          ],
          21,
          { placeholder: 'body' }
        ) +
        text(
          'Body 过期时',
          503,
          150,
          398,
          305,
          [
            { text: '19:45', size: 49, bold: true, color: colors.accent },
            { text: '两个人几乎同时点了确认', size: 25, bold: true, before: 13 },
            {
              text: '18 号收到递补短信，17 号也点开了旧链接。测试订单里出现两个有效报名码，现场却只有一个座位。',
              before: 18
            }
          ],
          21,
          { placeholder: 'body' }
        )
    },
    {
      title: '19:45 之后，谁能拿到票？',
      layout: 'bullets',
      content: ({ text, colors, table }) =>
        text(
          'Body 18 号的确认回执',
          54,
          111,
          418,
          183,
          [
            { text: '18 号的手机', size: 16, color: colors.muted },
            { text: '候补成功', size: 32, bold: true, color: colors.accent, before: 6 },
            { text: '河岸爵士夜已为你留好座位。打开「我的报名」，入场时出示报名码。', before: 10 }
          ],
          20,
          { placeholder: 'body', fill: 'E8F0E8', inset: 15 }
        ) +
        text(
          '17 号的过期回执',
          503,
          111,
          403,
          183,
          [
            { text: '17 号的手机', size: 16, color: colors.muted },
            { text: '确认时间已过', size: 32, bold: true, before: 6 },
            { text: '这次名额已留给下一位。如仍想参加，可以回到活动页重新排队。', before: 10 }
          ],
          20,
          { fill: 'EEEAE0', inset: 15 }
        ) +
        table(
          '名额和报名码的验收记录',
          54,
          318,
          [145, 321, 386],
          [
            ['测试账号', '名额记录', '重复打开原链接'],
            ['18 号', '这一个座位归 18 号', '看到同一个报名码'],
            ['17 号', '原名额已到期', '仍然提示过期，不再出票']
          ],
          53
        )
    },
    {
      title: '20 项验收，通过了 17 项',
      layout: 'bullets',
      content: ({ text, note, colors }) =>
        text(
          'Body 验收结论',
          650,
          145,
          258,
          290,
          [
            { text: '12 → 17', size: 42, color: colors.accent, bold: true },
            { text: '仍不能开放', size: 23, bold: true, before: 12 },
            { text: '两个问题能复现：旧链接还能出票，有时到期却没叫下一位。', before: 16 },
            { text: '另有一项待测：手机断网重连后，会不会再发一次通知。', before: 12 }
          ],
          18,
          { placeholder: 'body' }
        ) + note('示例验收记录。两轮沿用同一组 20 项用例，每类各 5 项。未测项不计入通过数。')
    },
    {
      title: '周三重跑全部 20 项',
      layout: 'bullets',
      content: ({ lead, table, note }) =>
        lead('先修两个已知问题，再用两部手机争同一个座位。') +
        table(
          '周三分工',
          54,
          171,
          [138, 177, 537],
          [
            ['交接时间', '负责人', '交给下一位的东西'],
            ['11:00', '报名服务开发', '同时提交旧链接和新链接，订单只生成一个有效码'],
            ['13:00', '通知服务开发', '到期只通知下一位，留下发送时间与回执'],
            ['16:30', '测试负责人', '补做断网重连，重跑全部 20 项，附两台手机回执和订单记录']
          ],
          66
        ) +
        note('17:00 由票务产品负责人核对结果，并把周四的开放安排发给现场运营。')
    },
    {
      title: '全部通过后，先开一场',
      layout: 'end',
      dark: true,
      content: ({ text, colors }) =>
        text(
          'Body 开放条件',
          54,
          153,
          407,
          308,
          [
            { text: '20 / 20', size: 52, bold: true },
            { text: '周三全部通过才开放', size: 24, bold: true, before: 12 },
            {
              text: '须能从两台手机的回执和订单记录中确认，同一空位只出一个有效码。周四 10:00 开放，运营值守首小时。',
              before: 16
            }
          ],
          19,
          { color: colors.white, placeholder: 'body' }
        ) +
        text(
          '未通过时的安排',
          506,
          169,
          388,
          280,
          [
            { text: '有一项没过怎么办？', size: 26, bold: true },
            {
              text: '自动候补保持关闭。现场运营沿用候补名单，按顺序逐人联系，每人保留 15 分钟，确认后在原订单上出票。',
              before: 20
            },
            { text: '修复并通过同一组验收后，再定开放日期。', before: 15 }
          ],
          20,
          { color: colors.white }
        )
    }
  ],
  chart: {
    title: '两轮验收中各组通过的项数',
    categories: ['排队顺序', '并发确认', '到期递补', '消息重试'],
    series: [
      { name: '周一首测', values: [5, 2, 3, 2] },
      { name: '周二复测', values: [5, 4, 4, 4] }
    ]
  }
};
