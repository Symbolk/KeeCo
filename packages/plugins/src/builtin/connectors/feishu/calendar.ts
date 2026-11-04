import type { Plugin } from '@keeco/cordis';
import {
  ConnectionInvokeError,
  ConnectorInvokeError,
  EgressError,
  type ConnectorDefinition
} from '@keeco/connections';
import { feishuCalendarOperations, invokeFeishuCalendar } from './calendar-protocol.js';

export function createFeishuNativeCalendarConnector(): ConnectorDefinition {
  return {
    id: 'feishu-calendar',
    provider: 'feishu',
    version: '2.0.0',
    operations: feishuCalendarOperations,
    async invoke(operation, input, exec) {
      exec.signal.throwIfAborted();
      if (!input || typeof input !== 'object' || Array.isArray(input))
        throw new ConnectorInvokeError('feishu_invalid_input', '日历请求参数不合法。');
      try {
        return await invokeFeishuCalendar(operation, input as Record<string, unknown>, {
          now: () => Date.now(),
          revalidate: async () => {
            exec.signal.throwIfAborted();
          },
          async request(path) {
            exec.signal.throwIfAborted();
            const response = await exec.fetch(`https://open.feishu.cn/open-apis/${path}`, {
              method: 'GET',
              signal: exec.signal,
              headers: { accept: 'application/json', 'user-agent': 'KeeCo' }
            });
            exec.signal.throwIfAborted();
            if (response.status !== 200) throw new Error('feishu_request_refused');
            const raw: unknown = await response.json();
            exec.signal.throwIfAborted();
            if (
              !raw ||
              typeof raw !== 'object' ||
              Array.isArray(raw) ||
              (raw as Record<string, unknown>).code !== 0
            )
              throw new Error('feishu_response_invalid');
            return raw as Record<string, unknown>;
          }
        });
      } catch (error) {
        if (error instanceof EgressError && error.code === 'egress_audit_failed') throw error;
        exec.signal.throwIfAborted();
        if (error instanceof ConnectionInvokeError || error instanceof EgressError) throw error;
        throw new ConnectorInvokeError(
          'feishu_request_failed',
          '飞书日历读取失败，请检查授权或稍后重试。'
        );
      }
    }
  };
}

export function createFeishuCalendarPlugin(): Plugin.Object {
  return {
    name: '@keeco/plugins/builtin/connectors/feishu/calendar',
    inject: ['connections'],
    apply(ctx) {
      ctx.connections.connector(createFeishuNativeCalendarConnector());
    }
  };
}
