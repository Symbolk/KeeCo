import { describe, expect, it } from 'vitest';
import { marketProductStatus } from './MarketProductCard';

describe('marketProductStatus', () => {
  it('maps revision and archive states for catalog cards', () => {
    expect(
      marketProductStatus({
        status: 'active',
        latestRevisionId: 'rev-1',
        latestRevisionStatus: 'ready',
        latestRevisionRevoked: false
      })
    ).toEqual({ label: '可用', tone: 'ready' });
    expect(
      marketProductStatus({
        status: 'active',
        latestRevisionStatus: 'needs_resolution',
        latestRevisionRevoked: false
      })
    ).toEqual({ label: '未创建', tone: 'pending' });
    expect(
      marketProductStatus({
        status: 'active',
        latestRevisionId: 'rev-1',
        latestRevisionStatus: 'needs_resolution',
        latestRevisionRevoked: false
      })
    ).toEqual({ label: '待解析', tone: 'pending' });
    expect(
      marketProductStatus({
        status: 'archived',
        latestRevisionId: 'rev-1',
        latestRevisionStatus: 'ready',
        latestRevisionRevoked: false
      })
    ).toEqual({ label: '已归档', tone: 'archived' });
    expect(
      marketProductStatus({
        status: 'active',
        latestRevisionId: 'rev-1',
        latestRevisionStatus: 'ready',
        latestRevisionRevoked: true
      })
    ).toEqual({ label: '已撤销', tone: 'revoked' });
  });
});
