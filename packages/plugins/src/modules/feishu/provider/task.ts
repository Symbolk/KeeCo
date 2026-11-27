import { ZodError, z } from 'zod';
import {
  ConnectionInvokeError,
  ConnectorInvokeError,
  EgressError,
  type ConnectorDefinition,
  type ConnectorExec
} from '@keeco/connections';
import { feishuDomainOperations, token, type FeishuDomainTransport } from './domain-protocol.js';
import { feishuDomainTransport } from './domain-readers.js';

// Same strict shape as the domain reader, so a malformed GUID fails at input
// validation instead of surfacing as a provider data error after the call.
const taskGuid = token.describe(
  '任务 GUID，先调用 get-my-tasks 或 search 获取，再传入本参数，例如 "task123"'
);
const isoTime = z.string().min(1).max(64).describe('ISO 8601 时间');

const readInput = z.object({ taskGuid }).strict();

const myTasksInput = z
  .object({
    query: z.string().max(200).optional().describe('按任务摘要过滤，支持部分匹配'),
    completed: z
      .boolean()
      .optional()
      .describe('true 只看已完成，false 只看未完成，省略时两者都返回'),
    createdFrom: isoTime.optional().describe('只看此时间之后创建的任务'),
    dueFrom: isoTime.optional().describe('只看截止时间在此之后的任务'),
    dueTo: isoTime.optional().describe('只看截止时间在此之前的任务')
  })
  .strict();

const relatedInput = z
  .object({
    completed: z
      .boolean()
      .optional()
      .describe('true 只看已完成，false 只看未完成，省略时两者都返回')
  })
  .strict();

const searchInput = z
  .object({
    query: z.string().min(1).max(200).describe('搜索关键词'),
    creatorIds: z.array(z.string().min(1)).max(20).optional().describe('创建人 open_id 列表'),
    assigneeIds: z.array(z.string().min(1)).max(20).optional().describe('负责人 open_id 列表'),
    followerIds: z.array(z.string().min(1)).max(20).optional().describe('关注人 open_id 列表'),
    completed: z.boolean().optional().describe('true 只看已完成，false 只看未完成'),
    dueFrom: isoTime.optional().describe('只看截止时间在此之后的任务'),
    dueTo: isoTime.optional().describe('只看截止时间在此之前的任务')
  })
  .strict();

const tasklistsInput = z.object({}).strict();

const readTaskOperation = feishuDomainOperations.find(
  (entry) => entry.connectorId === 'feishu-todos' && entry.id === 'read-task'
);
if (!readTaskOperation) throw new Error('feishu_task_operation_missing');
const readTask = readTaskOperation.read;

const taskItem = z
  .object({
    guid: z.string().optional(),
    id: z.string().optional(),
    summary: z.string().optional(),
    url: z.string().optional(),
    created_at: z.string().optional(),
    updated_at: z.string().optional(),
    completed_at: z.string().optional(),
    due: z.object({ timestamp: z.string().optional() }).passthrough().optional()
  })
  .passthrough();

const tasklistItem = z
  .object({
    guid: z.string().optional(),
    name: z.string().optional(),
    description: z.string().optional(),
    created_at: z.string().optional(),
    updated_at: z.string().optional()
  })
  .passthrough();

async function pageAll<T>(
  transport: FeishuDomainTransport,
  build: (cursor?: string) => string,
  item: z.ZodType<T>,
  method: 'GET' | 'POST' = 'GET',
  body?: string
): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const data = z
      .object({
        items: z.array(item).optional(),
        has_more: z.boolean().optional(),
        page_token: z.string().optional()
      })
      .parse(await transport.json(build(cursor), method, body));
    items.push(...(data.items ?? []));
    cursor = data.has_more ? data.page_token : undefined;
    if (!cursor) break;
  }
  return items;
}

function toMillis(value: string | undefined): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value);
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function inRange(value: string | undefined, from?: string, to?: string): boolean {
  if (!from && !to) return true;
  const time = toMillis(value);
  if (time === undefined) return false;
  const fromMs = toMillis(from);
  const toMs = toMillis(to);
  if (fromMs !== undefined && time < fromMs) return false;
  if (toMs !== undefined && time > toMs) return false;
  return true;
}

/** Chat-facing Task reads. The domain reader stays application-only; this
 * connector exposes task, tasklist and search reads through the user OAuth lane. */
export function createFeishuTaskConnector(): ConnectorDefinition {
  const taskScopes: string[][] = [['task:task:read']];
  const tasklistScopes: string[][] = [['task:tasklist:read']];
  return {
    id: 'feishu-task',
    provider: 'feishu',
    version: '1.0.0',
    operations: [
      {
        id: 'read-task',
        title: '按 GUID 读取飞书任务详情',
        version: '1.0.0',
        effect: 'none',
        requiredScopes: [],
        requiredScopeAlternatives: taskScopes,
        resourceType: 'feishu.task',
        dataClasses: ['personal-read'],
        credentialIdentities: ['user'],
        inputSchema: z.toJSONSchema(readInput),
        timeoutMs: 60_000
      },
      {
        id: 'get-my-tasks',
        title: '列出分配给我的飞书任务',
        version: '1.0.0',
        effect: 'none',
        requiredScopes: [],
        requiredScopeAlternatives: taskScopes,
        resourceType: 'feishu.task',
        dataClasses: ['personal-read'],
        credentialIdentities: ['user'],
        inputSchema: z.toJSONSchema(myTasksInput),
        timeoutMs: 60_000
      },
      {
        id: 'get-related-tasks',
        title: '列出与我相关的飞书任务',
        version: '1.0.0',
        effect: 'none',
        requiredScopes: [],
        requiredScopeAlternatives: taskScopes,
        resourceType: 'feishu.task',
        dataClasses: ['personal-read'],
        credentialIdentities: ['user'],
        inputSchema: z.toJSONSchema(relatedInput),
        timeoutMs: 60_000
      },
      {
        id: 'search',
        title: '搜索飞书任务',
        version: '1.0.0',
        effect: 'none',
        requiredScopes: [],
        requiredScopeAlternatives: taskScopes,
        resourceType: 'feishu.task',
        dataClasses: ['personal-read'],
        credentialIdentities: ['user'],
        inputSchema: z.toJSONSchema(searchInput),
        timeoutMs: 60_000
      },
      {
        id: 'list-tasklists',
        title: '列出飞书任务清单',
        version: '1.0.0',
        effect: 'none',
        requiredScopes: [],
        requiredScopeAlternatives: tasklistScopes,
        resourceType: 'feishu.tasklist',
        dataClasses: ['personal-read'],
        credentialIdentities: ['user'],
        inputSchema: z.toJSONSchema(tasklistsInput),
        timeoutMs: 60_000
      }
    ],
    async invoke(operation, input, exec: ConnectorExec) {
      const transport = feishuDomainTransport(exec);
      try {
        if (operation === 'read-task') {
          const parsed = readInput.safeParse(input);
          if (!parsed.success)
            throw new ConnectorInvokeError('feishu_invalid_input', '请提供有效的任务 GUID。');
          return await readTask({ taskGuid: parsed.data.taskGuid }, transport);
        }
        if (operation === 'get-my-tasks') {
          const parsed = myTasksInput.safeParse(input);
          if (!parsed.success)
            throw new ConnectorInvokeError('feishu_invalid_input', '请检查任务列表的过滤参数。');
          const query = parsed.data.query?.trim();
          const items = await pageAll(
            transport,
            (cursor) =>
              `task/v2/tasks?${new URLSearchParams({
                type: 'my_tasks',
                page_size: '50',
                user_id_type: 'open_id',
                ...(parsed.data.completed === undefined
                  ? {}
                  : { completed: String(parsed.data.completed) }),
                ...(cursor ? { page_token: cursor } : {})
              })}`,
            taskItem
          );
          return {
            items: items.filter(
              (item) =>
                (!query || (item.summary ?? '').includes(query)) &&
                inRange(item.created_at, parsed.data.createdFrom) &&
                inRange(item.due?.timestamp, parsed.data.dueFrom, parsed.data.dueTo)
            )
          };
        }
        if (operation === 'get-related-tasks') {
          const parsed = relatedInput.safeParse(input);
          if (!parsed.success)
            throw new ConnectorInvokeError('feishu_invalid_input', '请检查任务列表的过滤参数。');
          const items = await pageAll(
            transport,
            (cursor) =>
              `task/v2/task_v2/list_related_task?${new URLSearchParams({
                page_size: '100',
                user_id_type: 'open_id',
                ...(parsed.data.completed === false ? { completed: 'false' } : {}),
                ...(cursor ? { page_token: cursor } : {})
              })}`,
            taskItem
          );
          return {
            items:
              parsed.data.completed === undefined
                ? items
                : items.filter((item) =>
                    parsed.data.completed ? Boolean(item.completed_at) : !item.completed_at
                  )
          };
        }
        if (operation === 'search') {
          const parsed = searchInput.safeParse(input);
          if (!parsed.success)
            throw new ConnectorInvokeError(
              'feishu_invalid_input',
              '请提供搜索关键词，或至少一个过滤条件。'
            );
          const filter: Record<string, unknown> = {};
          if (parsed.data.creatorIds?.length) filter.creator_ids = parsed.data.creatorIds;
          if (parsed.data.assigneeIds?.length) filter.assignee_ids = parsed.data.assigneeIds;
          if (parsed.data.followerIds?.length) filter.follower_ids = parsed.data.followerIds;
          if (parsed.data.completed !== undefined) filter.is_completed = parsed.data.completed;
          if (parsed.data.dueFrom || parsed.data.dueTo)
            filter.due_time = {
              ...(parsed.data.dueFrom ? { start_time: parsed.data.dueFrom } : {}),
              ...(parsed.data.dueTo ? { end_time: parsed.data.dueTo } : {})
            };
          const body = JSON.stringify({
            query: parsed.data.query,
            ...(Object.keys(filter).length ? { filter } : {})
          });
          // Feishu caps the task search page size at 30.
          const items = await pageAll(
            transport,
            (cursor) =>
              `task/v2/tasks/search?${new URLSearchParams({
                page_size: '30',
                user_id_type: 'open_id',
                ...(cursor ? { page_token: cursor } : {})
              })}`,
            taskItem,
            'POST',
            body
          );
          return { items };
        }
        if (operation === 'list-tasklists') {
          const parsed = tasklistsInput.safeParse(input);
          if (!parsed.success)
            throw new ConnectorInvokeError('feishu_invalid_input', '任务清单列表不接受参数。');
          return {
            items: await pageAll(
              transport,
              (cursor) =>
                `task/v2/tasklists?${new URLSearchParams({
                  page_size: '50',
                  user_id_type: 'open_id',
                  ...(cursor ? { page_token: cursor } : {})
                })}`,
              tasklistItem
            )
          };
        }
        throw new ConnectorInvokeError('feishu_invalid_input', '飞书读取参数无效。');
      } catch (error) {
        exec.signal.throwIfAborted();
        if (error instanceof ZodError)
          throw new ConnectorInvokeError(
            'feishu_invalid_input',
            '飞书参数或返回数据格式无效，请确认任务 GUID 来自 get-my-tasks 或 search 的返回。'
          );
        if (
          error instanceof ConnectionInvokeError ||
          error instanceof EgressError ||
          error instanceof ConnectorInvokeError
        )
          throw error;
        throw new ConnectorInvokeError(
          'feishu_response_invalid',
          '飞书返回的数据不完整或格式无效，请稍后重试。'
        );
      }
    }
  };
}
