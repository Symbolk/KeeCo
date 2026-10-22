import type { MeetingLiveDraft, MeetingPoint } from '@keeco/contracts';
import { meetingCaptureIssueLabel } from '@keeco/contracts';

export function meetingMarkdown(draft: MeetingLiveDraft): string {
  const sections: [string, MeetingPoint[]][] = [
    ['AI 笔记', draft.digest?.notes ?? []],
    ['会议概览', draft.digest?.overview ?? []],
    ['已确认决定', draft.digest?.decisions ?? []],
    ['需求', draft.digest?.requirements ?? []],
    ['问题', draft.digest?.issues ?? []],
    ['风险', draft.digest?.risks ?? []],
    ['行动项', draft.digest?.actions ?? []],
    ['待确认问题', draft.digest?.questions ?? []]
  ];
  return [
    '# 会议笔记与纪要',
    `AI ${draft.finalized ? '最终草案' : '阶段草案'} · 第 ${draft.revision} 版 · 已整理 ${draft.processedThrough}/${draft.sources.length} 段。请核对原始转写。`,
    ...(draft.captureIssues?.length
      ? [
          '\n## 采集中断',
          '以下为采集端报告；已整理全部保存的转写不代表会议信息完整。',
          ...draft.captureIssues.map(
            (issue) =>
              `- ${Math.floor(issue.atMs / 1000)}s：${meetingCaptureIssueLabel(issue.reason)}`
          )
        ]
      : []),
    ...sections.flatMap(([title, points]) => [
      `\n## ${title}`,
      ...points.map(
        (point) =>
          `- ${point.text}${'owner' in point ? `（负责人：${point.owner}；期限：${'due' in point ? point.due : '待确认'}）` : ''} [转写 ${point.sources.join(', ')}]`
      )
    ]),
    '\n## 原始转写',
    '时间为转写接收时间，不代表精确发言时间；转写内容请结合原始录音核对。',
    ...draft.sources.map(
      (source) => `[${source.position}] ${Math.floor(source.elapsedMs / 1000)}s ${source.text}`
    )
  ].join('\n');
}
