import { expect, it } from 'vitest';
import { marketAgentBack } from './marketRoutes';

it('leads the agent editor back to the market page that opened it, with what was selected there', () => {
  const creator = marketAgentBack({ pathname: '/market/creator', search: '?type=agents&q=周报' });
  expect(creator).toEqual({ href: '/market/creator?type=agents&q=周报', label: '返回创作者中心' });
  expect(marketAgentBack({ pathname: '/market/agents' })).toEqual({
    href: '/market/agents',
    label: '返回智能体列表'
  });
  expect(marketAgentBack({ pathname: '/market/plugins', search: '?source=user' })).toEqual({
    href: '/market/plugins?source=user',
    label: '返回目录'
  });
  // A search that is not a query string is not carried along.
  expect(marketAgentBack({ pathname: '/market/creator', search: 'type=agents' })?.href).toBe(
    '/market/creator'
  );
});

it('keeps the agent library as the way back when the editor was not opened from a market page', () => {
  // Never a caller-supplied address: another surface, a traversal, or nothing at all.
  expect(marketAgentBack(undefined)).toBeUndefined();
  expect(marketAgentBack({ pathname: 'https://evil.example/market/x' })).toBeUndefined();
  expect(marketAgentBack({ pathname: '/market/../session' })).toBeUndefined();
  expect(marketAgentBack({ pathname: '/session/s1' })).toBeUndefined();
});
