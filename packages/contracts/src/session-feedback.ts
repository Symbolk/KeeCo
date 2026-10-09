import { z } from 'zod';

export const replyFeedbackReasons = {
  up: [
    '解决了我的问题',
    '遵循了我的指示',
    '代码/输出质量好',
    '快速高效',
    '有帮助的自主行为',
    '其他'
  ],
  down: [
    '没有解决我的问题',
    '未遵循我的指示',
    '代码/输出有误',
    '速度慢或效率低',
    '不恰当的自主行为',
    '其他'
  ]
} as const;

export const replyFeedbackSchema = z
  .strictObject({
    rating: z.enum(['up', 'down']),
    reasons: z.array(z.string().max(40)).max(6),
    details: z.string().trim().max(4000)
  })
  .superRefine((value, context) => {
    const allowed: readonly string[] = replyFeedbackReasons[value.rating];
    if (
      value.reasons.some((reason) => !allowed.includes(reason)) ||
      new Set(value.reasons).size !== value.reasons.length
    ) {
      context.addIssue({
        code: 'custom',
        message: '请选择与评价对应的反馈原因。',
        path: ['reasons']
      });
    }
    if (!value.reasons.length && !value.details) {
      context.addIssue({ code: 'custom', message: '请选择原因或填写详情。', path: ['details'] });
    }
  });

export type ReplyFeedbackInput = z.infer<typeof replyFeedbackSchema>;
export interface ReplyFeedbackView extends ReplyFeedbackInput {
  id: string;
  updatedAt: string;
}
