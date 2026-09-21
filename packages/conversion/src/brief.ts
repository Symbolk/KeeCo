import {
  conversionCreateIdempotencyKey,
  conversionProductName,
  conversionSkillKey
} from './identity.js';
import type { TargetKind } from './types.js';

/**
 * Construction briefs (P21e), ported verbatim from the legacy Go
 * `capabilityconversion/domain/brief.go`. The brief is the first
 * collaboration message: it pins MCP write-back identity and keeps the
 * employee's requirement intact.
 */

/** Matches the collaboration message limit so a conversion entry can start a
 * collaboration without being rejected. */
export const CONSTRUCTION_PROMPT_MAX_RUNES = 65536;

function runeLength(value: string): number {
  return Array.from(value).length;
}

function clampRunes(value: string, max: number): string {
  if (max < 1) return value;
  const runes = Array.from(value);
  return runes.length <= max ? value : runes.slice(0, max).join('');
}

function constructionBrief(kind: TargetKind, prompt: string, jobId: string): string {
  const name = conversionProductName(prompt);
  switch (kind) {
    case 'agent': {
      let brief =
        '你正在把来源能力转化为通明湖中台的智能体草稿。必须通过已接入的 MCP 工具把产物写回平台，不要只返回文字或文件。\n' +
        `创建时调用 create_agent，必须把 name 设为「${name}」；不要编造完整 spec，也不要传 instruction。`;
      const key = conversionCreateIdempotencyKey(jobId);
      if (key !== '') {
        brief += `\n必须把 idempotencyKey 设为 ${key}，不要改这个键。之后可用 get_agent 传入同一个 idempotencyKey 找回草稿。`;
      }
      return (
        brief +
        '\n' +
        '只用：list_agents / get_agent / get_agent_draft / create_agent / update_agent_draft。\n' +
        'MCP 工具名可能带服务器前缀，例如 agent-authoring_create_agent，按无前缀名选用。\n' +
        '产物必须停在草稿；不要声称已经准入或发布。'
      );
    }
    case 'skill': {
      let brief =
        '你正在把来源能力转化为通明湖中台的技能草稿。必须通过已接入的 MCP 工具把产物写回平台，不要只返回文字或文件。\n' +
        `创建时调用 create_skill，必须把 name 设为「${name}」，可选 description。`;
      const key = conversionSkillKey(jobId);
      if (key !== '') {
        brief += `\n必须把 key 设为 ${key}，不要编造别的 key。之后可用 get_skill 传入同一个 key 找回草稿。`;
      }
      return (
        brief +
        '\n' +
        'description 只写一两句，不要把整段建设过程贴进去。\n' +
        '只用：list_skills / get_skill / create_skill / update_skill / convert_source_to_skill_revision / get_skill_revision。\n' +
        'MCP 工具名可能带服务器前缀，例如 skills-admin_create_skill，按无前缀名选用。\n' +
        '产物必须停在草稿；不要声称技能已经发布。'
      );
    }
    case 'workflow': {
      let brief =
        '你正在把来源能力转化为通明湖中台的工作流草稿。必须通过已接入的 MCP 工具把产物写回平台，不要只返回文字或文件。\n' +
        `创建时调用 create_workflow，必须把 name 设为「${name}」；不要编造完整 spec，也不要传 instruction。`;
      const key = conversionCreateIdempotencyKey(jobId);
      if (key !== '') {
        brief += `\n必须把 idempotencyKey 设为 ${key}，不要改这个键。之后可用 get_workflow 传入同一个 idempotencyKey 找回草稿。`;
      }
      return (
        brief +
        '\n' +
        '只用：list_workflows / get_workflow / get_workflow_draft / create_workflow / update_workflow_draft。\n' +
        'MCP 工具名可能带服务器前缀，例如 workflow-authoring_create_workflow，按无前缀名选用。\n' +
        '产物必须停在草稿；不要声称已经准入或发布。'
      );
    }
    case 'plugin': {
      let brief =
        '你正在把来源能力转化为通明湖中台的插件草稿。必须通过已接入的 MCP 工具把产物写回平台，不要只返回文字或文件。\n' +
        `创建时调用 create_plugin，必须把 name 设为「${name}」。`;
      const key = conversionCreateIdempotencyKey(jobId);
      if (key !== '') {
        brief += `\n必须把 idempotencyKey 设为 ${key}，不要改这个键。之后可用 get_plugin 传入同一个 idempotencyKey 找回草稿。`;
      }
      return (
        brief +
        '\n' +
        '只用：list_plugins / get_plugin / create_plugin / update_plugin_draft。\n' +
        'MCP 工具名可能带服务器前缀，例如 plugin-authoring_create_plugin，按无前缀名选用。\n' +
        '产物必须停在草稿；不要声称已经发布、安装或启用。'
      );
    }
  }
}

/** The first collaboration message: brief plus the untouched requirement. */
export function constructionPrompt(kind: TargetKind, prompt: string, jobId: string): string {
  const trimmed = prompt.trim();
  const brief = constructionBrief(kind, trimmed, jobId);
  if (brief === '') return clampRunes(trimmed, CONSTRUCTION_PROMPT_MAX_RUNES);
  const combined = `${brief}\n\n用户需求：\n${trimmed}`;
  return runeLength(combined) <= CONSTRUCTION_PROMPT_MAX_RUNES
    ? combined
    : clampRunes(trimmed, CONSTRUCTION_PROMPT_MAX_RUNES);
}
