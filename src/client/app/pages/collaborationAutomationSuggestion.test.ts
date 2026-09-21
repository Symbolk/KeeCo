import { describe, expect, it } from 'vitest';
import { collaborationAutomationCandidates } from './collaborationAutomationSuggestion';

describe('collaboration automation suggestions', () => {
  it('extracts scheduled action lines without interpreting their schedule', () => {
    const result = collaborationAutomationCandidates(`
## 待办与负责人
- 明天上午 09:00：提醒我召开项目启动会，参会人和地点待确认。
- 明天（周报截止 18:00）：提醒大家提交周报，负责人待确认。

当前结论：本段没有新增决策。
`);

    expect(result).toEqual([
      '明天上午 09:00：提醒我召开项目启动会，参会人和地点待确认。',
      '明天（周报截止 18:00）：提醒大家提交周报，负责人待确认。'
    ]);
  });

  it('does not suggest automation for an ordinary next-round recommendation', () => {
    expect(
      collaborationAutomationCandidates(
        '建议进入下一轮面试，并在面试中确认候选人的 Python 与审计经验。'
      )
    ).toEqual([]);
  });

  it('ignores completed history while accepting a future calendar date', () => {
    expect(collaborationAutomationCandidates('今天 10:00 已完成并发送项目报告。')).toEqual([]);
    expect(collaborationAutomationCandidates('9月10日提醒我提交项目验收材料。')).toEqual([
      '9月10日提醒我提交项目验收材料。'
    ]);
  });

  it('deduplicates exact candidates', () => {
    const candidate = `| 每周五 18:00 | 汇总本周项目风险并发送周报 |`;
    expect(collaborationAutomationCandidates(`${candidate}\n${candidate}`)).toEqual([
      '每周五 18:00 · 汇总本周项目风险并发送周报'
    ]);
  });

  it('does not offer nested report contents as separate scheduled tasks', () => {
    const result = collaborationAutomationCandidates(`
## 周期性安排
- 自本周起，每周五 17:30：汇总试运行情况并形成项目周报：
  - 本周振动异常情况汇总
  - 维护进度更新
  - 下周风险提示
`);

    expect(result).toEqual(['自本周起，每周五 17:30：汇总试运行情况并形成项目周报：']);
  });

  it('extracts the task row from a periodic Markdown table and ignores its annotations', () => {
    const result = collaborationAutomationCandidates(`
## 二、一次性待办
| # | 事项 | 责任人 | 截止时间 | 交付物 |
|---|---|---|---|---|
| 1 | 补齐三台关键设备的振动传感器点位表 | 王工 | 2026-09-05 11:00 | 点位表 |

> 备注：该点位表为周报数据源的前置依赖，逾期将影响本周五交付。

## 三、周期性安排
| 触发时间 | 执行主体 | 动作 | 输出物 | 受众 |
|---|---|---|---|---|
| **每周五 17:30**（自本周 2026-09-04 起） | 创建助手 | 汇总本周振动异常、维护进度、下周风险 | 《预测性维护试运行周报》 | 项目组全体成员（用于复盘） |

> 首次触发：2026-09-04 17:30。如需启用定时任务，请在确认点位表交付后另行发起创建指令。
`);

    expect(result).toEqual([
      '每周五 17:30（自本周 2026-09-04 起） · 创建助手 · 汇总本周振动异常、维护进度、下周风险 · 《预测性维护试运行周报》 · 项目组全体成员（用于复盘）'
    ]);
  });

  it('prefers explicit action items over meeting metadata and earlier deadlines', () => {
    const result = collaborationAutomationCandidates(`
**会议时间：** 2026年9月3日（周四）

## 二、风险
| 风险描述 | 应对措施 |
| 告警阈值未经复核 | 设备组在本周五前完成复核并确认 |

## 三、后续安排
| 事项 | 完成时间 |
| 复核告警阈值并签字确认 | 2026-09-05（周六）前 |

## 四、待办
- **明天上午 10:00：提醒我复核三台关键设备的传感器点位清单。**
- **每周五 17:30：汇总试运行告警与误报情况并发送项目周报。**
`);

    expect(result).toEqual([
      '明天上午 10:00：提醒我复核三台关键设备的传感器点位清单。',
      '每周五 17:30：汇总试运行告警与误报情况并发送项目周报。'
    ]);
  });
});

it('does not turn delivered program output into a scheduled task', () => {
  expect(
    collaborationAutomationCandidates(
      [
        '排期计算器已经全部完成并核验。',
        '团队示例实际运行结果：',
        '```text',
        '起始日期（上一阶段收工交付）: 2026-09-21（周一）',
        '最早可上线日期: 2026-09-29（周二）',
        '```',
        '下载项目后运行 `node cli.js 2026-09-21 交付:2` 即可。'
      ].join('\n')
    )
  ).toEqual([]);
});

it('ignores fenced examples without hiding a real follow-up reminder', () => {
  expect(
    collaborationAutomationCandidates(
      [
        '````markdown',
        '## 待办',
        '- 明天 09:00 提醒我提交周报',
        '```',
        '- 每周五 18:00 汇总项目报告',
        '````',
        '~~~text',
        '下周一提醒我交付材料',
        '~~~',
        '    明天提醒我提交示例报告',
        '> 明天提醒我提交引用中的报告',
        '## 待办',
        '- 明天 10:00 提醒我核对团队停工日期'
      ].join('\n')
    )
  ).toEqual(['明天 10:00 提醒我核对团队停工日期']);
  expect(collaborationAutomationCandidates('```text\n明天提醒我提交报告')).toEqual([]);
});

it('keeps example subsections separate from the actual action list', () => {
  expect(
    collaborationAutomationCandidates(
      [
        '## 使用示例',
        '明天 09:00 提醒我提交周报',
        '### 行动项',
        '- 每周五 18:00 汇总报告',
        '## 实际待办',
        '- 明天 10:00 提醒我核对团队停工日期'
      ].join('\n')
    )
  ).toEqual(['明天 10:00 提醒我核对团队停工日期']);
});

it('does not schedule delivered feature descriptions containing weekdays and completion words', () => {
  const delivery = [
    '**1. 新版确实包含停工日期功能**。已读取项目当前内容确认：新增 `--no-work` 选项支持停工日期，周六周日照常跳过，最早可上线日期也会顺延。',
    '这次改动的内容就这些：新增可配置不工作日期、README 与帮助文本更新、补充停工相关测试。没有遗留未完成的工作，两个版本加上说明已全部交付。',
    '软件支持每周五自动汇总报告，这是可选功能。',
    '明天 10:00 提醒我核对团队反馈。'
  ].join('\n');
  expect(collaborationAutomationCandidates(delivery)).toEqual(['明天 10:00 提醒我核对团队反馈。']);
});
