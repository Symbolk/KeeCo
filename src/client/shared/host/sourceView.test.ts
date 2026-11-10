import { describe, expect, it } from 'vitest';

import { sourceFailureSummary } from './sourceView';

describe('source failure banner', () => {
  it('renders nothing when every source is usable', () => {
    expect(sourceFailureSummary([], 3)).toBeNull();
  });

  it('scopes one expired credential to that source and leaves the rest alone', () => {
    const summary = sourceFailureSummary(
      [{ peerKind: 'cloud', peerLabel: '团队云', reason: 'auth-expired' }],
      2
    );
    expect(summary).not.toBeNull();
    expect(summary!.label).toBe('云端「团队云」授权已失效');
    expect(summary!.tone).toBe('warning');
    expect(summary!.detail).toMatch(/仅影响这些来源/u);
    expect(summary!.detail).toContain('其他 2 个来源');
    expect(summary!.detail).toMatch(/不受影响/u);
  });

  it('never presents a single source failure as a global sign-out', () => {
    const summary = sourceFailureSummary(
      [{ peerKind: 'web', peerLabel: '公司浏览器', reason: 'revoked' }],
      0
    );
    expect(summary!.detail).toMatch(/本机数据仍可用/u);
    expect(summary!.label).not.toMatch(/登录/u);
    expect(summary!.label).not.toMatch(/全部/u);
  });

  it('treats a network interruption as pending, not as lost authorization', () => {
    const summary = sourceFailureSummary(
      [{ peerKind: 'desktop', peerLabel: '办公室 Mac', reason: 'network' }],
      1
    );
    expect(summary).toMatchObject({ tone: 'pending' });
    expect(summary!.label).toContain('连接中断');
  });

  it('lists each affected source when several fail at once', () => {
    const summary = sourceFailureSummary(
      [
        { peerKind: 'cloud', peerLabel: '团队云', reason: 'auth-expired' },
        { peerKind: 'device', peerLabel: '会议室传感器', reason: 'forbidden' }
      ],
      1
    );
    expect(summary!.label).toContain('2 个来源暂不可用');
    expect(summary!.detail).toContain('云端「团队云」');
    expect(summary!.detail).toContain('受限设备「会议室传感器」');
    expect(summary!.detail).toContain('无访问资格');
  });
});
