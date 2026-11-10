// A skip is recorded through the existing durable answer route, never as an approval.
export const SKIPPED_QUESTION_ANSWER =
  '跳过此问题，请基于已有信息继续，不要重复追问。跳过不代表选择任何选项、授予权限或形成长期偏好；缺少必要信息的部分请如实说明。';

export function isSkippedQuestionAnswer(answer: unknown): boolean {
  return (
    answer === SKIPPED_QUESTION_ANSWER ||
    answer === '这次先跳过，不用追问，也不要把跳过当成我的长期偏好。'
  );
}
