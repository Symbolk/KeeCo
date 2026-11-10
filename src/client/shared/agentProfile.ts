import { localizedAsset } from '@keeco/contracts';
import { catalogCategories } from './catalogPresentation';
import { i18n } from './i18n';
import type { AgentCatalogView } from './api';

type AgentProfileSource = Partial<AgentCatalogView>;

export interface AgentEffectiveProfile {
  name: string;
  subtitle: string;
  description: string;
  tags: string[];
  avatarUrl: string;
}

export function resolveAgentEffectiveProfile(
  agent?: AgentProfileSource | null
): AgentEffectiveProfile {
  const source = { ...agent, tags: stringListFrom(agent?.tags) };
  const tags = catalogCategories(source).map((tag) => tag.label);
  const display = localizedAsset(agent ?? {}, i18n.language);
  const avatarUrl = textFrom(agent?.avatarUrl);

  return {
    name: textFrom(display.name, agent?.name, 'Agent'),
    subtitle: textFrom(agent?.subtitle),
    description: textFrom(display.description, agent?.description),
    tags,
    avatarUrl: avatarUrl
  };
}

function textFrom(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function stringListFrom(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean);
  }
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(/[,\s，]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}
