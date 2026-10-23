import deepseek from '../llm/deepseek.svg';
import openclaw from './openclaw.svg';
import hermes from './hermes-agent.svg';
import codex from './codex.svg';
import cursor from './cursor.svg';
import kimi from './kimi-work.svg';
import claude from './claude-code.svg';
import opencode from './opencode.svg';
import zcode from './zcode.png';
import workbuddy from './workbuddy.png';
import { externalAgentNames, type ExternalAgentProvider } from '@keeco/contracts';
export const externalAgentIcons: Record<ExternalAgentProvider, string> = {
  codex,
  cursor,
  'kimi-work': kimi,
  'claude-code': claude,
  opencode,
  zcode,
  workbuddy,
  'deepseek-harness': deepseek,
  openclaw,
  'hermes-agent': hermes
};

/** Keep the displayed name and avatar bound to the same provider across entry points. */
export function externalAgentProfile(provider: unknown): { name: string; avatarUrl?: string } {
  if (typeof provider !== 'string' || !Object.hasOwn(externalAgentIcons, provider)) {
    return { name: '外部智能体' };
  }
  const source = provider as ExternalAgentProvider;
  return { name: externalAgentNames[source], avatarUrl: externalAgentIcons[source] };
}
