import { describe, expect, it } from 'vitest';
import { feishuAccountPermissionGroups } from '../packages/plugins/src/modules/feishu/src/client/account-permissions.js';

const pkg = {
  publicActions: [
    { id: 'feishu-minutes.read-transcript', title: '读取飞书妙记转写', description: '读取转写' },
    { id: 'feishu-minutes.search', title: '搜索飞书妙记', description: '搜索妙记' },
    { id: 'feishu-minutes.detail', title: '读取飞书妙记基础信息', description: '读取基础信息' },
    { id: 'feishu-minutes.artifacts', title: '读取飞书妙记产物', description: '读取产物' }
  ],
  capabilityGroups: [
    {
      id: 'minutes',
      capabilities: [
        'feishu-minutes.read-transcript',
        'feishu-minutes.search',
        'feishu-minutes.detail',
        'feishu-minutes.artifacts'
      ]
    }
  ],
  declaredCapabilities: [
    {
      id: 'feishu-minutes.read-transcript',
      permissions: [
        {
          connection: 'feishu',
          identities: ['user'],
          scopeAlternatives: [['minutes:minutes.transcript:export']]
        }
      ]
    },
    {
      id: 'feishu-minutes.search',
      permissions: [
        {
          connection: 'feishu',
          identities: ['user'],
          scopeAlternatives: [['minutes:minutes.search:read']]
        }
      ]
    },
    {
      id: 'feishu-minutes.detail',
      permissions: [
        {
          connection: 'feishu',
          identities: ['user'],
          scopeAlternatives: [['minutes:minutes.basic:read']]
        }
      ]
    },
    {
      id: 'feishu-minutes.artifacts',
      permissions: [
        {
          connection: 'feishu',
          identities: ['user'],
          scopeAlternatives: [['minutes:minutes.artifacts:read']]
        }
      ]
    }
  ]
} as unknown as Parameters<typeof feishuAccountPermissionGroups>[0];

describe('Feishu account permission groups', () => {
  it('builds the Minutes group from the public actions and requests every new scope', () => {
    const groups = feishuAccountPermissionGroups(pkg, 'zh-CN');
    const minutes = groups.find((group) => group.id === 'minutes');
    expect(minutes?.title).toBe('妙记访问权限');
    expect(minutes?.entries.map((entry) => entry.id)).toEqual([
      'feishu-minutes.read-transcript',
      'feishu-minutes.search',
      'feishu-minutes.detail',
      'feishu-minutes.artifacts'
    ]);
    expect(minutes?.entries.flatMap((entry) => entry.scopes)).toEqual([
      ['minutes:minutes.transcript:export'],
      ['minutes:minutes.search:read'],
      ['minutes:minutes.basic:read'],
      ['minutes:minutes.artifacts:read']
    ]);
  });
});
