import type { MemoryItem, MemoryKind } from '@tlaic/shared/api';
import agentsPersona from './fixtures/persona/AGENTS.md?raw';
import soulPersona from './fixtures/persona/SOUL.md?raw';
import toolsPersona from './fixtures/persona/TOOLS.md?raw';
import userPersona from './fixtures/persona/USER.md?raw';

export interface MemoryImportPreview {
  bundleName: string;
  items: MemoryItem[];
  ignoredTrajectories: number;
  ignoredDeletedSessions: number;
  sessionAttachmentCount: number;
  dateRange: [string, string] | null;
  adapter?: string;
}

interface ReadableImportFile {
  name: string;
  webkitRelativePath?: string;
  text(): Promise<string>;
}

const MAX_SESSION_MESSAGES = 80;
const MAX_TRAJECTORY_LINES = 2000;

export async function parseOpenClawBundle(
  files: Iterable<ReadableImportFile>
): Promise<MemoryImportPreview> {
  const entries = Array.from(files);
  const paths = entries.map(filePath);
  const bundleName = paths[0]?.split('/')[0] || '上传文件';
  let ignoredTrajectories = 0;
  let ignoredDeletedSessions = 0;
  const sessionItems: MemoryItem[] = [];
  const trajectoryItems: MemoryItem[] = [];
  const memoryItems: MemoryItem[] = [];

  for (const file of entries) {
    const path = stripBundleRoot(filePath(file));
    const lower = path.toLocaleLowerCase();

    if (lower.includes('trajectory-exports/')) {
      ignoredTrajectories += 1;
      continue;
    }
    if (lower.endsWith('.trajectory-path.json')) {
      ignoredTrajectories += 1;
      continue;
    }
    if (lower.endsWith('.trajectory.jsonl')) {
      const sessionId = path.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0] ?? path;
      trajectoryItems.push(await parseTrajectoryItem(path, sessionId, await file.text()));
      continue;
    }
    if (/sessions\/.*\.jsonl\.deleted\./i.test(path)) {
      ignoredDeletedSessions += 1;
      continue;
    }
    if (/sessions\/.*\.jsonl$/i.test(path)) {
      const sessionId = path.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0] ?? path;
      sessionItems.push(parseSessionItem(path, sessionId, await file.text()));
      continue;
    }
    if (
      lower === 'manifest.txt' ||
      lower.endsWith('/manifest.txt') ||
      lower.endsWith('/sessions.json')
    ) {
      continue;
    }

    if (lower.endsWith('.md')) {
      const rawMarkdown = await file.text();
      const persona = /(?:^|\/)persona\/[^/]+\.md$/i.test(path);
      memoryItems.push(markdownItem(path, rawMarkdown, persona));
      continue;
    }
    if (lower.endsWith('.json')) {
      const parsed = parseJsonItem(path, await file.text());
      if (parsed) memoryItems.push(parsed);
    }
  }

  const sessionIds = new Set(
    sessionItems.map((item) => item.sessionId).filter(Boolean) as string[]
  );
  const trajectoryBySession = new Map<string, number>();
  for (const item of trajectoryItems) {
    if (!item.sessionId) continue;
    trajectoryBySession.set(item.sessionId, (trajectoryBySession.get(item.sessionId) ?? 0) + 1);
  }

  for (const item of memoryItems) {
    if (!item.sessionId) continue;
    item.attachmentCount = sessionIds.has(item.sessionId) ? 1 : 0;
    item.trajectoryCount = trajectoryBySession.get(item.sessionId) ?? 0;
    item.links.push({ to: `openclaw:session:${item.sessionId}`, rel: 'session' });
  }

  const items = [...memoryItems, ...sessionItems, ...trajectoryItems];
  const dates = items
    .flatMap((item) => (item.occurredAt ? [item.occurredAt] : []))
    .sort((left, right) => left.localeCompare(right));
  return {
    bundleName,
    items,
    ignoredTrajectories,
    ignoredDeletedSessions,
    sessionAttachmentCount: sessionItems.length,
    dateRange: dates.length ? [dates[0], dates[dates.length - 1]] : null
  };
}

function filePath(file: ReadableImportFile): string {
  return (file.webkitRelativePath || file.name).replaceAll('\\', '/');
}

function stripBundleRoot(path: string): string {
  const parts = path.split('/');
  return parts.length > 1 ? parts.slice(1).join('/') : path;
}

function markdownItem(path: string, rawMarkdown: string, persona: boolean): MemoryItem {
  const sessionId = rawMarkdown.match(/\*\*Session ID\*\*:\s*([^\s]+)/i)?.[1];
  const channel = rawMarkdown.match(/\*\*Source\*\*:\s*([^\s]+)/i)?.[1];
  const occurredAt = persona ? null : parseOccurredAt(path, rawMarkdown);
  const body = rawMarkdown
    .replace(/^#.*$/m, '')
    .replace(/^-\s+\*\*[^*]+\*\*:.*$/gm, '')
    .replace(/^#+\s+/gm, '')
    .trim();
  const title = persona ? personaTitle(path) : inferTitle(rawMarkdown, body, occurredAt);
  return {
    id: `openclaw:${path}`,
    occurredAt,
    title,
    summary: plainText(body).slice(0, 180),
    source: 'openclaw',
    kind: persona ? 'persona' : 'memory',
    sessionId,
    sourcePath: path,
    rawMarkdown,
    links: persona ? [] : [{ to: 'openclaw:persona/USER.md', rel: 'persona' }],
    pluginStatus: 'none',
    sourceChannel: channel
  };
}

function parseSessionItem(path: string, sessionId: string, jsonl: string): MemoryItem {
  const lines = jsonl.split(/\r?\n/).filter((line) => line.trim());
  const messages: string[] = [];
  let occurredAt: string | null = null;
  let messageCount = 0;

  for (const line of lines) {
    try {
      const value = JSON.parse(line) as {
        type?: string;
        timestamp?: string;
        message?: { role?: string; content?: unknown };
      };
      if (!occurredAt && value.timestamp) occurredAt = value.timestamp;
      if (value.type !== 'message') continue;
      const text = extractVisibleText(value.message?.content);
      if (!text) continue;
      messageCount += 1;
      if (messages.length < MAX_SESSION_MESSAGES) {
        messages.push(`**${value.message?.role ?? 'message'}**: ${text}`);
      }
    } catch {
      // ignore malformed lines
    }
  }

  const preview = messages.join('\n\n');
  const truncated =
    messageCount > MAX_SESSION_MESSAGES
      ? `\n\n> 仅展示前 ${MAX_SESSION_MESSAGES} 条可见消息，共 ${messageCount} 条。`
      : '';
  return {
    id: `openclaw:session:${sessionId}`,
    occurredAt,
    title: `Session ${sessionId.slice(0, 8)}`,
    summary: `可见消息 ${messageCount} 条`,
    source: 'openclaw',
    kind: 'session',
    sessionId,
    sourcePath: path,
    rawMarkdown: `# Session ${sessionId}\n\n${preview || '_无可显示消息_'}${truncated}`,
    links: [],
    pluginStatus: 'none',
    attachmentCount: 1,
    trajectoryCount: 0
  };
}

async function parseTrajectoryItem(
  path: string,
  sessionId: string,
  jsonl: string
): Promise<MemoryItem> {
  const counts = new Map<string, number>();
  let eventCount = 0;
  let firstTs: string | null = null;
  let lastTs: string | null = null;
  const lines = jsonl.split(/\r?\n/);
  const limit = Math.min(lines.length, MAX_TRAJECTORY_LINES);

  for (let index = 0; index < limit; index += 1) {
    const line = lines[index]?.trim();
    if (!line) continue;
    try {
      const value = JSON.parse(line) as { type?: string; ts?: string; timestamp?: string };
      const type = value.type || 'unknown';
      counts.set(type, (counts.get(type) ?? 0) + 1);
      eventCount += 1;
      const ts = value.ts || value.timestamp || null;
      if (ts) {
        if (!firstTs) firstTs = ts;
        lastTs = ts;
      }
    } catch {
      // ignore
    }
  }

  const more = lines.length > MAX_TRAJECTORY_LINES ? lines.length - MAX_TRAJECTORY_LINES : 0;
  const rows = [...counts.entries()]
    .sort((left, right) => right[1] - left[1])
    .map(([type, count]) => `| ${type} | ${count} |`)
    .join('\n');
  const rawMarkdown = [
    `# Trajectory ${sessionId}`,
    '',
    `- **Session ID**: ${sessionId}`,
    `- **事件数**: ${eventCount}${more ? `（另有未扫描 ${more} 行）` : ''}`,
    `- **时间范围**: ${firstTs ?? '—'} ~ ${lastTs ?? '—'}`,
    '',
    '| 事件类型 | 次数 |',
    '| --- | ---: |',
    rows || '| (empty) | 0 |',
    '',
    '> 轨迹仅供浏览，不会进入时间轴，也不会推送到记忆插件。'
  ].join('\n');

  return {
    id: `openclaw:trajectory:${sessionId}`,
    occurredAt: firstTs,
    title: `Trajectory ${sessionId.slice(0, 8)}`,
    summary: `${eventCount} 个运行事件`,
    source: 'openclaw',
    kind: 'trajectory' as MemoryKind,
    sessionId,
    sourcePath: path,
    rawMarkdown,
    links: [{ to: `openclaw:session:${sessionId}`, rel: 'session' }],
    pluginStatus: 'none',
    trajectoryCount: 1
  };
}

function parseOccurredAt(path: string, markdown: string): string | null {
  const header = markdown.match(
    /^#\s*Session:\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}(?::\d{2})?)\s*(?:GMT)?([+-]\d{1,2})?/im
  );
  if (header) {
    const seconds = header[2].length === 5 ? `${header[2]}:00` : header[2];
    const zone = header[3]
      ? `${header[3].startsWith('-') ? '-' : '+'}${header[3].replace(/[+-]/, '').padStart(2, '0')}:00`
      : '+08:00';
    return `${header[1]}T${seconds}${zone}`;
  }
  const name = path.match(/(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})/);
  return name ? `${name[1]}-${name[2]}-${name[3]}T${name[4]}:${name[5]}:00+08:00` : null;
}

function inferTitle(markdown: string, body: string, occurredAt: string | null): string {
  const heading = [...markdown.matchAll(/^#{1,6}\s+(.+)$/gm)]
    .map((match) => match[1].trim())
    .find((value) => !/^(Session:|Conversation Summary$)/i.test(value));
  if (heading) return heading;
  const first = plainText(body)
    .replace(/^(user|assistant):\s*/i, '')
    .split(/[。！？\n]/)[0]
    .trim();
  return first.slice(0, 48) || (occurredAt ? `会话记忆 ${occurredAt.slice(0, 16)}` : '导入记忆');
}

function personaTitle(path: string): string {
  return path.split('/').at(-1)?.replace(/\.md$/i, '') ?? '人设';
}

function plainText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`|[\]()!-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractVisibleText(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content
    .filter(
      (part) =>
        part &&
        typeof part === 'object' &&
        (part as { type?: string }).type === 'text' &&
        Boolean((part as { text?: string }).text?.trim())
    )
    .map((part) => String((part as { text?: string }).text ?? '').trim())
    .join('\n')
    .trim();
}

function parseJsonItem(path: string, text: string): MemoryItem | null {
  try {
    const value = JSON.parse(text) as Partial<MemoryItem>;
    if (!value.title && !value.rawMarkdown) return null;
    return {
      id: value.id ?? `upload:${path}`,
      occurredAt: value.occurredAt ?? null,
      title: value.title ?? path,
      summary: value.summary ?? '',
      source: value.source ?? 'upload',
      kind: value.kind ?? 'memory',
      sessionId: value.sessionId,
      sourcePath: value.sourcePath ?? path,
      rawMarkdown: value.rawMarkdown ?? `\`\`\`json\n${text}\n\`\`\``,
      links: value.links ?? [],
      pluginStatus: value.pluginStatus ?? 'none'
    };
  } catch {
    return null;
  }
}

const sampleSessionId = '76668b28-df3d-4f1a-b19a-a00e965d649f';

const sampleMemories: MemoryItem[] = [
  {
    id: 'openclaw:memory/memory/2026-07-07-1843.md',
    occurredAt: '2026-07-07T18:43:25+08:00',
    title: 'SD-WebUI 生成「一个女孩」',
    summary: '用户要求用 192.168.110.70:7860 与模型追梦女孩出图。',
    source: 'openclaw',
    kind: 'memory',
    sessionId: sampleSessionId,
    sourcePath: 'memory/memory/2026-07-07-1843.md',
    rawMarkdown: `# Session: 2026-07-07 18:43:25 GMT+8

- **Session ID**: ${sampleSessionId}
- **Source**: webchat

## Conversation Summary

user: 使用http://192.168.110.70:7860/的sd-webui，模型使用"追梦女孩Dream_Girl_9.0Advance"，帮我生成一张"一个女孩"的图片
assistant: 很遗憾，我无法直接访问外部网站或运行图像生成工具。但我可以指导你如何在SD-WebUI中手动设置并生成你的请求。`,
    links: [
      { to: 'openclaw:persona/USER.md', rel: 'persona' },
      { to: `openclaw:session:${sampleSessionId}`, rel: 'session' }
    ],
    pluginStatus: 'none',
    sourceChannel: 'webchat',
    attachmentCount: 1,
    trajectoryCount: 1
  },
  {
    id: 'openclaw:memory/memory/2026-07-07-1819.md',
    occurredAt: '2026-07-07T18:19:26+08:00',
    title: '泡泡玛特盲盒价格调研',
    summary: '闲鱼与小红书上的泡泡玛特盲盒价格对比，含 Labubu / Crybaby 溢价。',
    source: 'openclaw',
    kind: 'memory',
    sessionId: '71b6eb1f-8487-424c-975b-aeb85e72cbc5',
    sourcePath: 'memory/memory/2026-07-07-1819.md',
    rawMarkdown: `# Session: 2026-07-07 18:19:26 GMT+8

- **Session ID**: 71b6eb1f-8487-424c-975b-aeb85e72cbc5
- **Source**: webchat

## Conversation Summary

assistant: ## 泡泡玛特盲盒价格调研报告

我通过网络搜索和资讯整理，为你调研了闲鱼和小红书上的泡泡玛特盲盒价格情况。

| 系列名称 | 官方价格 | 闲鱼价格范围 |
| --- | --- | --- |
| Molly系列 | 69元 | 45-80元 |
| Labubu系列 | 69元 | 60-150元 |
| Crybaby系列 | 69元 | 80-300元 |`,
    links: [
      { to: 'openclaw:persona/USER.md', rel: 'persona' },
      { to: 'openclaw:session:71b6eb1f-8487-424c-975b-aeb85e72cbc5', rel: 'session' }
    ],
    pluginStatus: 'none',
    sourceChannel: 'webchat',
    attachmentCount: 0,
    trajectoryCount: 1
  },
  {
    id: 'openclaw:memory/memory/2026-07-07-1824.md',
    occurredAt: '2026-07-07T18:24:00+08:00',
    title: '图片视觉能力验证',
    summary: '同日会话摘要，用于验证视觉相关能力。',
    source: 'openclaw',
    kind: 'memory',
    sessionId: '5a221da2-32f0-4383-821e-32202c5b73ee',
    sourcePath: 'memory/memory/2026-07-07-1824.md',
    rawMarkdown: `# Session: 2026-07-07 18:24:00 GMT+8

- **Session ID**: 5a221da2-32f0-4383-821e-32202c5b73ee

## Conversation Summary

user: 帮我确认当前模型是否支持图片理解。
assistant: 已核对配置，图片相关能力取决于当前模型与网关设置。`,
    links: [{ to: 'openclaw:persona/USER.md', rel: 'persona' }],
    pluginStatus: 'none',
    sourceChannel: 'webchat'
  },
  {
    id: 'openclaw:memory/memory/2026-07-07-1843-2.md',
    occurredAt: '2026-07-07T18:43:40+08:00',
    title: 'SD-WebUI 参数确认',
    summary: '同日补充记忆，确认出图参数与模型名称。',
    source: 'openclaw',
    kind: 'memory',
    sessionId: '178c2a68-1991-4df3-ae66-e5fae8ff58b4',
    sourcePath: 'memory/memory/2026-07-07-1843-2.md',
    rawMarkdown: `# Session: 2026-07-07 18:43:40 GMT+8

- **Session ID**: 178c2a68-1991-4df3-ae66-e5fae8ff58b4

## Conversation Summary

user: 再确认一下模型名和出图参数。
assistant: 模型建议继续使用追梦女孩 Dream_Girl_9.0Advance，Prompt 保持「一个女孩」。`,
    links: [
      { to: 'openclaw:persona/USER.md', rel: 'persona' },
      { to: 'openclaw:session:178c2a68-1991-4df3-ae66-e5fae8ff58b4', rel: 'session' }
    ],
    pluginStatus: 'none',
    sourceChannel: 'webchat',
    attachmentCount: 1
  },
  {
    id: 'openclaw:memory/memory/2026-06-01-1335.md',
    occurredAt: '2026-06-01T13:35:00+08:00',
    title: '早期会话摘要',
    summary: 'OpenClaw 导出的早期会话记忆。',
    source: 'openclaw',
    kind: 'memory',
    sessionId: '10f00a8d-caed-4b26-a176-d39706e7d12f',
    sourcePath: 'memory/memory/2026-06-01-1335.md',
    rawMarkdown: `# Session: 2026-06-01 13:35:00 GMT+8

- **Session ID**: 10f00a8d-caed-4b26-a176-d39706e7d12f

## Conversation Summary

user: 先帮我记住后续协作偏好。
assistant: 好的，后续会按你的偏好整理上下文。`,
    links: [{ to: 'openclaw:persona/USER.md', rel: 'persona' }],
    pluginStatus: 'none',
    sourceChannel: 'webchat'
  }
];

const samplePersonas: MemoryItem[] = [
  {
    id: 'openclaw:persona/SOUL.md',
    occurredAt: null,
    title: 'SOUL',
    summary: 'OpenClaw 常驻人设：助手性格、边界与连续性。',
    source: 'openclaw',
    kind: 'persona',
    sourcePath: 'persona/SOUL.md',
    rawMarkdown: soulPersona,
    links: [],
    pluginStatus: 'none'
  },
  {
    id: 'openclaw:persona/USER.md',
    occurredAt: null,
    title: 'USER',
    summary: 'OpenClaw 常驻人设：关于当前用户的上下文。',
    source: 'openclaw',
    kind: 'persona',
    sourcePath: 'persona/USER.md',
    rawMarkdown: userPersona,
    links: [],
    pluginStatus: 'none'
  },
  {
    id: 'openclaw:persona/AGENTS.md',
    occurredAt: null,
    title: 'AGENTS',
    summary: 'OpenClaw 常驻人设：工作区启动、记忆与协作约定。',
    source: 'openclaw',
    kind: 'persona',
    sourcePath: 'persona/AGENTS.md',
    rawMarkdown: agentsPersona,
    links: [],
    pluginStatus: 'none'
  },
  {
    id: 'openclaw:persona/TOOLS.md',
    occurredAt: null,
    title: 'TOOLS',
    summary: 'OpenClaw 常驻人设：本机工具与环境备注。',
    source: 'openclaw',
    kind: 'persona',
    sourcePath: 'persona/TOOLS.md',
    rawMarkdown: toolsPersona,
    links: [],
    pluginStatus: 'none'
  }
];

const sampleSessions: MemoryItem[] = [
  {
    id: `openclaw:session:${sampleSessionId}`,
    occurredAt: '2026-07-07T10:26:02.742Z',
    title: `Session ${sampleSessionId.slice(0, 8)}`,
    summary: '可见消息 2 条',
    source: 'openclaw',
    kind: 'session',
    sessionId: sampleSessionId,
    sourcePath: `sessions/${sampleSessionId}.jsonl`,
    rawMarkdown: `# Session ${sampleSessionId}

**user**: 使用http://192.168.110.70:7860/的sd-webui，模型使用"追梦女孩Dream_Girl_9.0Advance"，帮我生成一张"一个女孩"的图片

**assistant**: 很遗憾，我无法直接访问外部网站或运行图像生成工具。但我可以指导你如何在SD-WebUI中手动设置并生成你的请求。`,
    links: [],
    pluginStatus: 'none',
    attachmentCount: 1,
    trajectoryCount: 1
  },
  {
    id: 'openclaw:session:178c2a68-1991-4df3-ae66-e5fae8ff58b4',
    occurredAt: '2026-08-07T08:43:07.131Z',
    title: 'Session 178c2a68',
    summary: '可见消息 2 条',
    source: 'openclaw',
    kind: 'session',
    sessionId: '178c2a68-1991-4df3-ae66-e5fae8ff58b4',
    sourcePath: 'sessions/178c2a68-1991-4df3-ae66-e5fae8ff58b4.jsonl',
    rawMarkdown: `# Session 178c2a68-1991-4df3-ae66-e5fae8ff58b4

**user**: 你好

**assistant**: 你好！有什么我可以帮你的吗？`,
    links: [],
    pluginStatus: 'none',
    attachmentCount: 1
  }
];

const sampleTrajectories: MemoryItem[] = [
  {
    id: `openclaw:trajectory:${sampleSessionId}`,
    occurredAt: '2026-07-07T10:26:02.742Z',
    title: `Trajectory ${sampleSessionId.slice(0, 8)}`,
    summary: '4 个运行事件',
    source: 'openclaw',
    kind: 'trajectory',
    sessionId: sampleSessionId,
    sourcePath: `trajectories/${sampleSessionId}.trajectory.jsonl`,
    rawMarkdown: `# Trajectory ${sampleSessionId}

- **Session ID**: ${sampleSessionId}
- **事件数**: 4
- **时间范围**: 2026-07-07T10:26:02.742Z ~ 2026-07-07T10:26:05.000Z

| 事件类型 | 次数 |
| --- | ---: |
| session.started | 1 |
| prompt.submitted | 1 |
| model.completed | 1 |
| session.ended | 1 |

> 轨迹仅供浏览，不会进入时间轴，也不会推送到记忆插件。`,
    links: [{ to: `openclaw:session:${sampleSessionId}`, rel: 'session' }],
    pluginStatus: 'none',
    trajectoryCount: 1
  }
];

export const openClawSampleItems: MemoryItem[] = [
  ...sampleMemories,
  ...samplePersonas,
  ...sampleSessions,
  ...sampleTrajectories
];
