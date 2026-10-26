const scheduleCue =
  /(?:今天|明天|后天|本周|下周|下个月|月底|每(?:天|日|周|月)|工作日|(?:周|星期)[一二三四五六日天]|上午|中午|下午|晚上|截止|定时|\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?|\d{1,2}月\d{1,2}日|(?:[01]?\d|2[0-3])[:：][0-5]\d|\d{1,2}[点时])/u;

const actionCue =
  /(?:待办|提醒|跟进|提交|发送|汇总|检查|复盘|开会|周报|日报|报告|交付|完成|安排|确认|回访|通知|审核|处理)/u;

const completedCue = /(?:已|已经)(?:完成|提交|发送|汇总|处理|结束|关闭|交付)/u;

const primaryActionSectionCue =
  /(?:待办|行动项|行动清单|任务清单|下一步行动|后续行动|跟进行动|周期性安排|周期安排|定期安排|自动任务|定时任务)/u;

const secondaryActionSectionCue = /(?:后续安排|后续计划|执行计划)/u;

// Outside an action section, require an actual scheduling instruction at the
// beginning of the line. Dates or weekdays inside a feature explanation do
// not turn the entire paragraph into a task.
const scheduledInstructionStart =
  /^(?:(?:请|建议|记得|帮我|在)\s*)*(?:提醒|定时|自动|今天|明天|后天|本周|下周|下个月|月底|每(?:个)?工作日|每[天日周月]|(?:周|星期)[一二三四五六日天]|上午|中午|下午|晚上|\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?|\d{1,2}月\d{1,2}日|(?:[01]?\d|2[0-3])[:：][0-5]\d)/u;

function normalizeCandidateLine(value: string): string {
  return value
    .trim()
    .replace(/^(?:>|#{1,6}\s+|[-*+]\s+|\d{1,2}[.)、]\s*)/u, '')
    .replace(/^\|+|\|+$/gu, '')
    .replace(/\s*\|\s*/gu, ' · ')
    .replace(/\*\*|__|~~|`/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function actionSectionRank(heading: string): number {
  if (primaryActionSectionCue.test(heading)) return 2;
  if (secondaryActionSectionCue.test(heading)) return 1;
  return 0;
}

function markdownListIndent(value: string): number | undefined {
  const match = value.match(/^([ \t]*)(?:[-*+]|\d{1,2}[.)、])[ \t]+/u);
  if (!match) return undefined;
  return match[1].replace(/\t/gu, '    ').length;
}

function markdownTableCells(value: string): string[] | undefined {
  const trimmed = value.trim();
  if (!trimmed.includes('|')) return undefined;
  const cells = trimmed
    .replace(/^\|/u, '')
    .replace(/\|$/u, '')
    .split('|')
    .map((cell) => cell.trim());
  return cells.length > 1 ? cells : undefined;
}

function isMarkdownTableDivider(value: string): boolean {
  const cells = markdownTableCells(value);
  return Boolean(cells?.every((cell) => /^:?-{3,}:?$/u.test(cell)));
}

function isCandidateAnnotation(rawLine: string, normalizedLine: string): boolean {
  return /^\s*>/u.test(rawLine) || /^(?:备注|说明|注|首次触发)[:：]/u.test(normalizedLine);
}

/** Finds scheduled action lines for a review form. This hint never creates a task. */
export function collaborationAutomationCandidates(text: string, limit = 4): string[] {
  if (!text.trim() || limit < 1) return [];
  const rawLines = text.split(/\r?\n/gu);
  const candidates: Array<{ line: string; sectionRank: number }> = [];
  const seen = new Set<string>();
  let sectionRank = 0;
  let parentCandidateIndent: number | undefined;
  let fence: { marker: string; length: number } | undefined;
  let exampleSectionDepth: number | undefined;
  for (let index = 0; index < rawLines.length; index += 1) {
    const rawLine = rawLines[index] ?? '';
    const fenceMatch = rawLine.match(/^ {0,3}(`{3,}|~{3,})(.*)$/u);
    if (fence) {
      if (
        fenceMatch &&
        fenceMatch[1][0] === fence.marker &&
        fenceMatch[1].length >= fence.length &&
        !fenceMatch[2].trim()
      ) {
        fence = undefined;
      }
      continue;
    }
    if (fenceMatch) {
      fence = { marker: fenceMatch[1][0], length: fenceMatch[1].length };
      parentCandidateIndent = undefined;
      continue;
    }
    // Code examples (including an unfinished streamed fence) are evidence or
    // instructions for the reader, never requests to schedule an action.
    if (/^(?: {4}|\t)/u.test(rawLine) && parentCandidateIndent === undefined) continue;
    const headingMatch = rawLine.trim().match(/^(#{1,6})\s+(.+)$/u);
    if (headingMatch) {
      const depth = headingMatch[1].length;
      if (exampleSectionDepth !== undefined && depth <= exampleSectionDepth) {
        exampleSectionDepth = undefined;
      }
      const heading = normalizeCandidateLine(headingMatch[2]);
      if (/(?:示例|样例|运行结果|执行输出|历史记录|引用内容)/u.test(heading)) {
        exampleSectionDepth = Math.min(exampleSectionDepth ?? depth, depth);
      }
      sectionRank = actionSectionRank(heading);
      parentCandidateIndent = undefined;
      continue;
    }
    if (exampleSectionDepth !== undefined) continue;
    const listIndent = markdownListIndent(rawLine);
    if (
      listIndent !== undefined &&
      parentCandidateIndent !== undefined &&
      listIndent > parentCandidateIndent
    ) {
      continue;
    }
    if (
      (listIndent === undefined && rawLine.trim() !== '') ||
      (listIndent !== undefined &&
        parentCandidateIndent !== undefined &&
        listIndent <= parentCandidateIndent)
    ) {
      parentCandidateIndent = undefined;
    }
    const line = normalizeCandidateLine(rawLine);
    const prose = normalizeCandidateLine(rawLine.replace(/`+[^`]*`+/gu, ''));
    if (
      isMarkdownTableDivider(rawLine) ||
      (markdownTableCells(rawLine) && isMarkdownTableDivider(rawLines[index + 1] ?? '')) ||
      isCandidateAnnotation(rawLine, line)
    ) {
      continue;
    }
    if (
      line.length < 6 ||
      line.length > 320 ||
      !scheduleCue.test(prose) ||
      !actionCue.test(prose) ||
      (sectionRank === 0 && !scheduledInstructionStart.test(prose)) ||
      completedCue.test(line)
    ) {
      continue;
    }
    const key = line.toLocaleLowerCase('zh-CN');
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({ line, sectionRank });
    if (listIndent !== undefined) parentCandidateIndent = listIndent;
  }
  if (!candidates.length) return [];

  // Explicit action sections are authoritative when present. This prevents
  // document metadata and risk deadlines earlier in a long answer from
  // displacing the model's actual 待办/行动项 lines.
  const highestSectionRank = Math.max(...candidates.map((candidate) => candidate.sectionRank));
  const preferred = highestSectionRank
    ? candidates.filter((candidate) => candidate.sectionRank === highestSectionRank)
    : candidates;
  return preferred.slice(0, limit).map((candidate) => candidate.line);
}

export function collaborationAutomationIdempotencyKey(
  sourceRunId: string,
  sourceItemId: string
): string {
  return ['collaboration-automation', sourceRunId.trim(), sourceItemId.trim()].join(':');
}
