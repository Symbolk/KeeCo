import { assetSearchText, localizedAsset } from '@keeco/contracts';
import { i18n } from '../i18n';
import type { CapabilityItem } from './CapabilityDirectory';

// Concise list summaries; full explanations live in capabilityDetails.
const purposes: Record<string, string> = {
  'knowledge.bases.search': '帮你查找知识库的名称和基本信息，不会修改或删除知识库。',
  'knowledge.search': '在知识库中查找与你的问题有关的内容，并告诉你内容来自哪里。不会修改文档。',
  'knowledge.sources.read': '查看搜索结果引用的原文片段，方便你核对内容。不会修改文档。',
  'organization.people.search': '按姓名或邮箱查找同事，查看通讯录中允许你看到的信息。',
  'organization.teams.search': '查找企业中的团队，查看通讯录中允许你看到的团队信息。'
};
export function capabilityCopy(capability: CapabilityItem, language = i18n.language) {
  const text = localizedAsset(capability, language);
  return {
    title: text.name,
    purpose: language?.startsWith('en')
      ? text.description
      : (purposes[capability.id] ?? text.description)
  };
}

export function matchesCapability(capability: CapabilityItem, query: string) {
  return `${assetSearchText(capability)} ${capabilityCopy(capability).purpose} ${capability.id} ${capability.domain} ${capability.provider?.name ?? ''} ${capability.provider?.id ?? ''}`
    .toLocaleLowerCase()
    .includes(query.trim().toLocaleLowerCase());
}
