import type { MeetingLiveDraft, MeetingPoint } from '@keeco/contracts';

export function meetingMarkdown(draft: MeetingLiveDraft): string {
  const sections: [string, MeetingPoint[]][] = [
    ['AI 笔记', draft.digest?.notes ?? []],
    ['会议概览', draft.digest?.overview ?? []],
    ['已确认决定', draft.digest?.decisions ?? []],
    ['行动项', draft.digest?.actions ?? []],
    ['待确认问题', draft.digest?.questions ?? []]
  ];
  return [
    '# 会议笔记与纪要',
    `AI ${draft.finalized ? '最终草案' : '阶段草案'} · 第 ${draft.revision} 版 · 已整理 ${draft.processedThrough}/${draft.sources.length} 段。请核对原始转写。`,
    ...sections.flatMap(([title, points]) => [
      `\n## ${title}`,
      ...points.map(
        (point) =>
          `- ${point.text}${'owner' in point ? `（负责人：${point.owner}；期限：${'due' in point ? point.due : '待确认'}）` : ''} [转写 ${point.sources.join(', ')}]`
      )
    ]),
    '\n## 原始转写',
    ...draft.sources.map(
      (source) => `[${source.position}] ${Math.floor(source.elapsedMs / 1000)}s ${source.text}`
    )
  ].join('\n');
}
