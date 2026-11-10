import { z } from 'zod';

const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9][0-9 ()-]{0,31}$/u);
const text = z.string().min(1).max(8000);
const timestamp = z
  .string()
  .datetime({ offset: true })
  .refine((value) => Date.parse(value) >= 0 && Date.parse(value) <= 4102444800000);
const interval = { startAt: timestamp, endAt: timestamp };
const validInterval = (value: { startAt: string; endAt: string }) =>
  Date.parse(value.endAt) > Date.parse(value.startAt) &&
  Date.parse(value.endAt) - Date.parse(value.startAt) <= 31 * 86400000;
export const mobileContact = z.strictObject({
  name: z.string().max(500),
  phoneNumber: z.string().max(100)
});
export const mobileCalendarEvent = z.strictObject({
  title: z.string().max(500),
  startMs: z.number().finite(),
  endMs: z.number().finite(),
  allDay: z.boolean(),
  location: z.string().max(500)
});
export const mobileDeviceActions = {
  'media.pick': z.strictObject({}),
  'file.pick': z.strictObject({}),
  'file.export': z.strictObject({ attachmentId: z.string().uuid() }),
  'file.share': z.strictObject({ attachmentId: z.string().uuid() }),
  'contact.pick': z.strictObject({}),
  'calendar.list': z.strictObject(interval).refine(validInterval),
  'calendar.create': z
    .strictObject({
      ...interval,
      title: z.string().trim().min(1).max(500),
      notes: z.string().max(8000).optional(),
      location: z.string().max(500).optional()
    })
    .refine(validInterval),
  'photo.save': z.strictObject({ attachmentId: z.string().uuid() }),
  'sms.compose': z.strictObject({ recipients: z.array(phone).min(1).max(10), body: text }),
  'share.text': z.strictObject({ text }),
  'clipboard.write': z.strictObject({ text }),
  'phone.dial': z.strictObject({ number: phone }),
  'browser.open': z.strictObject({
    url: z
      .string()
      .url()
      .max(2048)
      .refine((value) => {
        try {
          const url = new URL(value);
          return url.protocol === 'https:' && !url.username && !url.password;
        } catch {
          return false;
        }
      })
  })
} as const;
export type MobileDeviceAction = keyof typeof mobileDeviceActions;
export const mobileDevicePayloads = {
  'device.describe': z.strictObject({}),
  'device.start': z
    .strictObject({
      action: z.enum(
        Object.keys(mobileDeviceActions) as [MobileDeviceAction, ...MobileDeviceAction[]]
      ),
      input: z.record(z.string(), z.unknown())
    })
    .superRefine((value, ctx) => {
      if (!mobileDeviceActions[value.action].safeParse(value.input).success)
        ctx.addIssue({ code: 'custom', message: 'Invalid device action' });
    }),
  'device.poll': z.strictObject({ id: z.string().uuid() }),
  'device.cancel': z.strictObject({ id: z.string().uuid() })
};
export type MobileDeviceOperation = keyof typeof mobileDevicePayloads;
export type MobileDeviceResult = {
  status: 'pending' | 'cancelled' | 'completed' | 'opened' | 'failed';
  code?: string;
  attachmentId?: string;
  contact?: z.infer<typeof mobileContact>;
  events?: z.infer<typeof mobileCalendarEvent>[];
  truncated?: boolean;
};

export const mobileDeviceLabels: Record<MobileDeviceAction, string> = {
  'media.pick': '选择照片或视频',
  'file.pick': '选择文件',
  'file.export': '导出文件',
  'file.share': '转发文件',
  'contact.pick': '选择联系人号码',
  'calendar.list': '查询手机日历',
  'calendar.create': '新建手机日程',
  'photo.save': '保存到相册',
  'sms.compose': '编写短信',
  'share.text': '系统分享',
  'clipboard.write': '复制文本',
  'phone.dial': '打开拨号',
  'browser.open': '打开网页'
};
