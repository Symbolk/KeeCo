import { z } from 'zod';
import { record } from '@keeco/shared/pluginUI/callValues';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

const trialChecks = z
  .array(
    z.union([
      z.object({ header: z.string().min(1).max(240), matched: z.boolean() }),
      z.object({ rowCell: z.string().min(1).max(240), matched: z.boolean() })
    ])
  )
  .max(2);

// Messages returned by the trusted page host. Other output stays in the receipt details.
const trialPageMessages = [
  '该菜单在当前页不可见或不唯一，请先查看当前页面。',
  '外部链接不属于当前网站。',
  '当前菜单项不是站内链接或子菜单。',
  '未找到已编译的查询控件。',
  '查询框不可见或不唯一。',
  '当前查询表单内没有唯一的搜索按钮。',
  '已点击搜索，尚未观察到结果表刷新。请在原网页核对。'
];

function kleinTrialPresentation(
  output: unknown,
  language: string
): {
  label: string;
  summary?: string | undefined;
  tone?: 'error' | 'warning';
} {
  const result = record(output);
  const needsInput = interfaceCopy('需要输入或核实', {}, language);
  const observation = record(result?.observation);
  if (result?.status === 'needs_input') {
    const message = trialPageMessages.find((text) => text === observation?.message);
    return {
      label: needsInput,
      tone: 'warning',
      summary:
        result.reason === 'resource_busy'
          ? interfaceCopy('标签页正在被控制。交还后先核对原页，再继续试跑。', {}, language)
          : message && interfaceCopy(message, {}, language)
    };
  }
  const checks = trialChecks.safeParse(result?.checks);
  if (!checks.success || !observation || observation.status !== undefined)
    return { label: needsInput, tone: 'warning' };
  if (result?.status === 'observed' && !checks.data.length)
    return { label: interfaceCopy('已观察页面', {}, language) };
  const missing = checks.data.filter((test) => !test.matched);
  if (result?.status === 'passed' && checks.data.length && !missing.length)
    return { label: interfaceCopy('试跑通过', {}, language) };
  if (result?.status === 'failed' && missing.length)
    return {
      label: interfaceCopy('未满足预期', {}, language),
      tone: 'error',
      summary: missing
        .map((test) =>
          'header' in test
            ? interfaceCopy('未找到表头“{{v0}}”', { v0: test.header }, language)
            : interfaceCopy('未找到单元格“{{v0}}”', { v0: test.rowCell }, language)
        )
        .join(' · ')
    };
  return { label: needsInput, tone: 'warning' };
}

export function kleinCallPresenter(tool: unknown) {
  return tool === 'klein.trial' ? kleinTrialPresentation : undefined;
}
