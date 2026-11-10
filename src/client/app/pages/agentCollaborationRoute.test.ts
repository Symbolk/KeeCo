import { describe, expect, it } from 'vitest';
import { agentCollaborationPath, agentHomePath, isDeckHomePath } from './agentCollaborationRoute';

describe('agentCollaborationRoute', () => {
  it('keeps Deck home on / and /agent', () => {
    expect(isDeckHomePath('/')).toBe(true);
    expect(isDeckHomePath('/agent')).toBe(true);
    expect(isDeckHomePath('/s/removed-legacy-route')).toBe(false);
    expect(isDeckHomePath('/aaas')).toBe(false);
    expect(isDeckHomePath('/market')).toBe(false);
    expect(isDeckHomePath('/market/agents')).toBe(false);
  });

  it('writes Collaboration as a query on / and keeps id+cid on /agent', () => {
    expect(
      agentCollaborationPath('3d2f1c4a-8b90-4e11-a222-b333c444d555', new URLSearchParams())
    ).toBe('/?cid=3d2f1c4a-8b90-4e11-a222-b333c444d555');
    expect(
      agentCollaborationPath(
        '3d2f1c4a-8b90-4e11-a222-b333c444d555',
        new URLSearchParams('id=grant-primary')
      )
    ).toBe('/agent?id=grant-primary&cid=3d2f1c4a-8b90-4e11-a222-b333c444d555');
    expect(agentHomePath('/agent', new URLSearchParams('id=grant-primary&cid=old'))).toBe(
      '/agent?id=grant-primary'
    );
    expect(agentHomePath('/agent', new URLSearchParams())).toBe('/agent');
  });
});
