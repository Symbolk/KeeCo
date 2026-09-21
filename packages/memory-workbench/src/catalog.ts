/**
 * Import adapter catalog (P16 batch 5), ported from the legacy Go
 * `memoryworkbench/service/catalog.go` plus the embedded OpenClaw sample
 * fixture (service.go fixtureOpenClaw). Persona markdown bodies are inlined
 * in persona-fixtures.ts (byte-identical to the legacy embed.FS files).
 */
import { PERSONA_AGENTS, PERSONA_SOUL, PERSONA_TOOLS, PERSONA_USER } from './persona-fixtures.js';
import type { MemoryWorkbenchItem } from './types.js';

const ADAPTER_ID_PATTERN = /^[a-z][a-z0-9._-]{0,63}$/;

export interface MemoryImportAdapter {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly hasSample: boolean;
  /** Present only when hasSample; builds the bundled sample items. */
  readonly sample?: () => MemoryWorkbenchItem[];
}

/** Legacy ImportAdapters. */
export function memoryImportAdapters(): MemoryImportAdapter[] {
  return [
    {
      id: 'openclaw',
      name: 'OpenClaw 导出',
      description: 'Memory markdown, persona files, and session transcripts.',
      hasSample: true,
      sample: openClawSample
    },
    {
      id: 'upload',
      name: '通用文件',
      description: 'Plain Markdown or MemoryItem JSON from any agent.',
      hasSample: false
    }
  ];
}

/** Legacy lookupAdapter (matches on the id with any -sample suffix removed). */
export function lookupMemoryImportAdapter(id: string): MemoryImportAdapter | undefined {
  const normalized = id
    .trim()
    .toLowerCase()
    .replace(/-sample$/, '');
  return memoryImportAdapters().find((adapter) => adapter.id === normalized);
}

/** Legacy validAdapterID. */
export function validMemoryAdapterId(id: string): boolean {
  return ADAPTER_ID_PATTERN.test(id);
}

const PERSONA_FIXTURES: Record<string, string> = {
  SOUL: PERSONA_SOUL,
  USER: PERSONA_USER,
  AGENTS: PERSONA_AGENTS,
  TOOLS: PERSONA_TOOLS
};

/** Legacy fixtureOpenClaw: 5 session memories, 4 personas, 1 session and
 * 1 trajectory sample. */
export function openClawSample(): MemoryWorkbenchItem[] {
  const samples: {
    path: string;
    occurredAt: string;
    title: string;
    summary: string;
    sessionId: string;
    raw: string;
  }[] = [
    {
      path: 'memory/memory/2026-07-07-1843.md',
      occurredAt: '2026-07-07T18:43:25+08:00',
      title: 'SD-WebUI 生成「一个女孩」',
      summary: '用户要求用 192.168.110.70:7860 与模型追梦女孩出图。',
      sessionId: '76668b28-df3d-4f1a-b19a-a00e965d649f',
      raw: '# Session: 2026-07-07 18:43:25 GMT+8\n\n- **Session ID**: 76668b28-df3d-4f1a-b19a-a00e965d649f\n- **Source**: webchat\n\n## Conversation Summary\n\nuser: 使用http://192.168.110.70:7860/的sd-webui，模型使用"追梦女孩Dream_Girl_9.0Advance"，帮我生成一张"一个女孩"的图片\nassistant: 很遗憾，我无法直接访问外部网站或运行图像生成工具。但我可以指导你如何在SD-WebUI中手动设置并生成你的请求。'
    },
    {
      path: 'memory/memory/2026-07-07-1843-2.md',
      occurredAt: '2026-07-07T18:43:40+08:00',
      title: 'SD-WebUI 参数确认',
      summary: '同日补充记忆，确认出图参数与模型名称。',
      sessionId: '178c2a68-1991-4df3-ae66-e5fae8ff58b4',
      raw: '# Session: 2026-07-07 18:43:40 GMT+8\n\n- **Session ID**: 178c2a68-1991-4df3-ae66-e5fae8ff58b4\n\n## Conversation Summary\n\nuser: 再确认一下模型名和出图参数。\nassistant: 模型建议继续使用追梦女孩 Dream_Girl_9.0Advance，Prompt 保持「一个女孩」。'
    },
    {
      path: 'memory/memory/2026-07-07-1824.md',
      occurredAt: '2026-07-07T18:24:00+08:00',
      title: '图片视觉能力验证',
      summary: '同日会话摘要，用于验证视觉相关能力。',
      sessionId: '5a221da2-32f0-4383-821e-32202c5b73ee',
      raw: '# Session: 2026-07-07 18:24:00 GMT+8\n\n## Conversation Summary\n\nuser: 帮我确认当前模型是否支持图片理解。\nassistant: 已核对配置，图片相关能力取决于当前模型与网关设置。'
    },
    {
      path: 'memory/memory/2026-07-07-1819.md',
      occurredAt: '2026-07-07T18:19:00+08:00',
      title: '泡泡玛特盲盒价格调研',
      summary: '闲鱼与小红书上的泡泡玛特盲盒价格对比。',
      sessionId: '71b6eb1f-8487-424c-975b-aeb85e72cbc5',
      raw: '# Session: 2026-07-07 18:19:26 GMT+8\n\n## Conversation Summary\n\nassistant: ## 泡泡玛特盲盒价格调研报告\n\n| 系列名称 | 官方价格 | 闲鱼价格范围 |\n| --- | --- | --- |\n| Labubu系列 | 69元 | 60-150元 |\n| Crybaby系列 | 69元 | 80-300元 |'
    },
    {
      path: 'memory/memory/2026-06-01-1335.md',
      occurredAt: '2026-06-01T13:35:00+08:00',
      title: '早期会话摘要',
      summary: 'OpenClaw 导出的早期会话记忆。',
      sessionId: '10f00a8d-caed-4b26-a176-d39706e7d12f',
      raw: '# Session: 2026-06-01 13:35:00 GMT+8\n\n## Conversation Summary\n\nuser: 先帮我记住后续协作偏好。\nassistant: 好的，后续会按你的偏好整理上下文。'
    }
  ];
  const items: MemoryWorkbenchItem[] = [];
  for (const sample of samples) {
    const occurredAt = new Date(sample.occurredAt);
    if (Number.isNaN(occurredAt.getTime())) {
      throw new Error('memoryworkbench: invalid built-in fixture timestamp');
    }
    items.push({
      id: `openclaw:${sample.path}`,
      occurredAt,
      title: sample.title,
      summary: sample.summary,
      source: 'openclaw',
      kind: 'memory',
      sessionId: sample.sessionId,
      sourcePath: sample.path,
      rawMarkdown: sample.raw,
      links: [
        { to: 'openclaw:persona/USER.md', rel: 'persona' },
        { to: `openclaw:session:${sample.sessionId}`, rel: 'session' }
      ],
      pluginStatus: 'none',
      sourceChannel: '',
      attachmentCount: 1,
      trajectoryCount: 1,
      revision: 0,
      updatedAt: new Date(0),
      contentDigest: '',
      importBatchId: '',
      latestPush: null
    });
  }
  const personas: { name: string; summary: string }[] = [
    { name: 'SOUL', summary: 'OpenClaw 常驻人设：助手性格、边界与连续性。' },
    { name: 'USER', summary: 'OpenClaw 常驻人设：关于当前用户的上下文。' },
    { name: 'AGENTS', summary: 'OpenClaw 常驻人设：工作区启动、记忆与协作约定。' },
    { name: 'TOOLS', summary: 'OpenClaw 常驻人设：本机工具与环境备注。' }
  ];
  for (const persona of personas) {
    const links =
      persona.name === 'USER'
        ? samples.map((sample) => ({ to: `openclaw:${sample.path}`, rel: 'persona' }))
        : [];
    const raw = PERSONA_FIXTURES[persona.name];
    if (raw === undefined) {
      throw new Error(`memoryworkbench: missing persona fixture ${persona.name}`);
    }
    items.push({
      id: `openclaw:persona/${persona.name}.md`,
      occurredAt: null,
      title: persona.name,
      summary: persona.summary,
      source: 'openclaw',
      kind: 'persona',
      sessionId: '',
      sourcePath: `persona/${persona.name}.md`,
      rawMarkdown: raw,
      links,
      pluginStatus: 'none',
      sourceChannel: '',
      attachmentCount: 0,
      trajectoryCount: 0,
      revision: 0,
      updatedAt: new Date(0),
      contentDigest: '',
      importBatchId: '',
      latestPush: null
    });
  }
  const sessionAt = new Date('2026-07-07T10:26:02Z');
  items.push(
    {
      id: 'openclaw:session:76668b28-df3d-4f1a-b19a-a00e965d649f',
      occurredAt: sessionAt,
      title: 'Session 76668b28',
      summary: '可见消息 2 条',
      source: 'openclaw',
      kind: 'session',
      sessionId: '76668b28-df3d-4f1a-b19a-a00e965d649f',
      sourcePath: 'sessions/76668b28-df3d-4f1a-b19a-a00e965d649f.jsonl',
      rawMarkdown:
        '# Session 76668b28-df3d-4f1a-b19a-a00e965d649f\n\n**user**: 使用http://192.168.110.70:7860/的sd-webui生成一张图片\n\n**assistant**: 我可以指导你在 SD-WebUI 中手动设置并生成请求。',
      links: [],
      pluginStatus: 'none',
      sourceChannel: '',
      attachmentCount: 1,
      trajectoryCount: 1,
      revision: 0,
      updatedAt: new Date(0),
      contentDigest: '',
      importBatchId: '',
      latestPush: null
    },
    {
      id: 'openclaw:trajectory:76668b28-df3d-4f1a-b19a-a00e965d649f',
      occurredAt: sessionAt,
      title: 'Trajectory 76668b28',
      summary: '4 个运行事件',
      source: 'openclaw',
      kind: 'trajectory',
      sessionId: '76668b28-df3d-4f1a-b19a-a00e965d649f',
      sourcePath: 'trajectories/76668b28-df3d-4f1a-b19a-a00e965d649f.trajectory.jsonl',
      rawMarkdown:
        '# Trajectory 76668b28-df3d-4f1a-b19a-a00e965d649f\n\n| 事件类型 | 次数 |\n| --- | ---: |\n| session.started | 1 |\n| prompt.submitted | 1 |\n| model.completed | 1 |\n| session.ended | 1 |\n\n> 轨迹仅供浏览，不会推送到记忆插件。',
      links: [{ to: 'openclaw:session:76668b28-df3d-4f1a-b19a-a00e965d649f', rel: 'session' }],
      pluginStatus: 'none',
      sourceChannel: '',
      attachmentCount: 0,
      trajectoryCount: 1,
      revision: 0,
      updatedAt: new Date(0),
      contentDigest: '',
      importBatchId: '',
      latestPush: null
    }
  );
  // Legacy sort: occurredAt descending, nulls last, stable.
  items.sort((a, b) => {
    if (a.occurredAt === null && b.occurredAt === null) return 0;
    if (a.occurredAt === null) return 1;
    if (b.occurredAt === null) return -1;
    return b.occurredAt.getTime() - a.occurredAt.getTime();
  });
  return items;
}
