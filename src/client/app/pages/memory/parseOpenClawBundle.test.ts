import { describe, expect, it } from 'vitest';
import { parseOpenClawBundle } from './parseOpenClawBundle';

function fixture(path: string, content: string) {
  return {
    name: path.split('/').at(-1) ?? path,
    webkitRelativePath: `openclaw-export/${path}`,
    text: async () => content
  };
}

describe('parseOpenClawBundle', () => {
  it('creates memory cards plus viewable session and trajectory records', async () => {
    const sessionId = '76668b28-df3d-4f1a-b19a-a00e965d649f';
    const preview = await parseOpenClawBundle([
      fixture(
        'memory/memory/2026-07-07-1843.md',
        `# Session: 2026-07-07 18:43:25 GMT+8

- **Session ID**: ${sessionId}
- **Source**: webchat

## Conversation Summary
### SD-WebUI 生成「一个女孩」
user: 请帮我生成图片`
      ),
      fixture('persona/USER.md', '# USER\n\n用户偏好简体中文。'),
      fixture(
        `sessions/${sessionId}.jsonl`,
        [
          JSON.stringify({ type: 'message', message: { role: 'user', content: '你好' } }),
          JSON.stringify({
            type: 'message',
            message: { role: 'assistant', content: [{ type: 'text', text: '你好！' }] }
          }),
          JSON.stringify({ type: 'thinking', content: 'hidden' })
        ].join('\n')
      ),
      fixture(
        `trajectories/${sessionId}.trajectory.jsonl`,
        [
          JSON.stringify({ type: 'session.started', ts: '2026-07-07T10:26:02.742Z' }),
          JSON.stringify({ type: 'prompt.submitted', ts: '2026-07-07T10:26:03.000Z' })
        ].join('\n')
      )
    ]);

    expect(preview.items.map((item) => item.kind).sort()).toEqual([
      'memory',
      'persona',
      'session',
      'trajectory'
    ]);
    expect(preview.items.find((item) => item.kind === 'memory')).toMatchObject({
      title: 'SD-WebUI 生成「一个女孩」',
      occurredAt: '2026-07-07T18:43:25+08:00',
      sessionId,
      attachmentCount: 1,
      trajectoryCount: 1
    });
    expect(preview.items.find((item) => item.kind === 'session')?.rawMarkdown).toContain(
      '**user**: 你好'
    );
    expect(preview.items.find((item) => item.kind === 'trajectory')?.rawMarkdown).toContain(
      'session.started'
    );
    expect(preview.sessionAttachmentCount).toBe(1);
  });

  it('skips deleted sessions and trajectory-exports while keeping per-session trajectories', async () => {
    const preview = await parseOpenClawBundle([
      fixture(
        'trajectories/a.trajectory.jsonl',
        '{"type":"session.started","ts":"2026-07-07T10:00:00Z"}'
      ),
      fixture('trajectory-exports/current-main/events.jsonl', '{"type":"prompt.submitted"}'),
      fixture('sessions/a.jsonl.deleted.2026-08-07T08-37-51.694Z', '{"type":"message"}')
    ]);

    expect(preview.items).toHaveLength(1);
    expect(preview.items[0].kind).toBe('trajectory');
    expect(preview.ignoredTrajectories).toBe(1);
    expect(preview.ignoredDeletedSessions).toBe(1);
  });
});
