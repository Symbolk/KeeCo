import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import type { PluginDisplayDocument } from './display';

/** Authored examples for mounted first-party capabilities. They are drafts, not execution grants. */
export function pluginScenarios(
  product: Pick<PluginDisplayDocument['product'], 'sourceNamespace' | 'packageKey'>
): string[] {
  if (product.sourceNamespace !== 'bundled') return [];
  const examples: Record<string, string[]> = {
    'agent-creator': ['创建一个会议纪要智能体，把讨论整理为决定和待办，先保存为草稿。'],
    'agent-optimizer': ['比较会议纪要智能体在遗漏负责人时的回答，提出一版改进指令。'],
    'skill-creator': ['创建一个提取待办的技能，保留负责人和截止日期，先保存为草稿。'],
    'skill-optimizer': ['比较待办提取技能在截止日期缺失时的输出，提出一版改进指令。'],
    'system-calendar': ['查看我明天的日程，列出时间和地点。'],
    'personal-todos': ['列出我尚未完成的待办，按到期时间排序。'],
    'personal-files': ['查找我最近使用的文件。'],
    'data-chat': ['查看我有权使用的数据源，帮我了解有哪些数据。'],
    whiteboard: [
      '把我分享的白板内容整理成一张流程图，保留原有文字。',
      '检查我选中的白板图形和连接关系，帮我理清步骤。',
      '把我选中的白板整理成图文笔记，保留图示和关键内容。'
    ],
    'connector-github': [
      '列出我有权访问的 GitHub 仓库，帮我找到正在维护的项目。',
      '查看这个 GitHub 合并请求的改动，整理需要关注的问题。',
      '汇总我最近提交的 GitHub 合并请求及其当前状态。'
    ],
    'connector-gitee': [
      '列出我有权访问的 Gitee 仓库。',
      '查看这个 Gitee 合并请求，归纳主要改动。',
      '读取这个 Gitee 仓库的分支，帮我确认要使用的版本。'
    ],
    feishu: [
      '查看我已授权的飞书日历，列出今天的日程。',
      '整理这周飞书日历里的会议，按日期列出时间和主题。',
      '查看下一场飞书日历会议的时间和地点。'
    ],
    'connector-tencent-meeting': [
      '查看我已授权的腾讯会议日程。',
      '整理这周的腾讯会议，按时间列出会议主题。',
      '查找下一场腾讯会议的详情和加入方式。'
    ],
    'connector-http-request': [
      '读取我已授权的 HTTPS 接口，整理返回的数据。',
      '帮我检查这个接口的响应状态和返回字段。',
      '准备一份 POST 请求内容，发送前让我确认。'
    ],
    coding: [
      '阅读这个项目，先帮我梳理要修改的模块和实施计划。',
      '检查当前代码改动，找出可能的缺陷并说明原因。',
      '帮我验证这次修改，整理测试结果和仍需确认的问题。'
    ],
    meeting: [
      '根据这场会议的记录整理纪要，标出待确认的信息。',
      '提取会议中提出的需求和问题，保留对应的讨论依据。',
      '把会议中的行动项整理为清单，区分负责人和截止时间。'
    ],
    'meeting-agenda': [
      '查看今天已同步的会议日程。',
      '整理未来一周的会议安排，标出时间冲突。',
      '查找这场会议关联的会话和记录。'
    ],
    office: [
      '把这份资料整理成结构清晰的 Word 文档。',
      '检查这张 Excel 表格的数据，汇总需要关注的结果。',
      '根据这些材料制作一份 PowerPoint 演示文稿。'
    ],
    memory: [
      '查找我们之前讨论过的项目约定。',
      '记住这个偏好，之后处理相关任务时使用。',
      '整理与这个任务有关的记忆，标明仍需确认的内容。'
    ],
    speech: [
      '转写这段音频，保留原话中的关键信息。',
      '把这段录音转为文字，方便我继续整理。',
      '检查语音转写内容，标出需要人工确认的片段。'
    ]
  };
  return (examples[product.packageKey] ?? []).map((text) => interfaceCopy(text));
}
