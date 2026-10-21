import deepseek from '../llm/deepseek.svg';
import openclaw from './openclaw.svg';
import hermes from './hermes-agent.svg';
import codex from './codex.svg';
import claude from './claude-code.svg';
import opencode from './opencode.svg';
import zcode from './zcode.png';
import workbuddy from './workbuddy.png';
import type { ExternalAgentProvider } from '@keeco/contracts';
export const externalAgentIcons: Record<ExternalAgentProvider, string> = {
  codex,
  'claude-code': claude,
  opencode,
  zcode,
  workbuddy,
  'deepseek-harness': deepseek,
  openclaw,
  'hermes-agent': hermes
};
