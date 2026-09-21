import type { ArtifactService } from '@keeco/artifacts';
import type { MatterService } from '@keeco/matter';
import type { AgentLifecycleService, AgentPlatformStore } from '@keeco/agent-platform';
import type { SkillService } from '@keeco/skills';
import type { CollaborationService } from '@keeco/collaboration';
import type { ConversionServiceDeps } from '../service.js';
import type { ConversionJob } from '../types.js';
import { createAgentPlatformConstructionResolver } from './agent-platform-construction.js';
import { createArtifactSourceResolver } from './artifacts-sources.js';
import { createCatalogProductWriter } from './catalog-products.js';
import {
  createCollaborationCanceller,
  createCollaborationReceiptObserver,
  createCollaborationStarter
} from './collaboration.js';
import { createMatterExperienceResolver } from './matter-experience.js';
import { createSkillNativeBuilder, type SkillDraftGenerator } from './skills-native.js';

/**
 * Composition helper (P21e round 2): build the real port set from the real
 * domain authorities. Every authority is optional AT THIS SEAM — the service
 * keeps each feature's honest refusal when its authority is absent (503-class
 * conversion_* errors), so a missing authority never degrades into fake
 * success; it simply stays unbound.
 */

export interface ConversionPortAuthorities {
  /** Artifacts plane for owner-checked attachment sources. */
  artifacts?: ArtifactService | null;
  /** Matter domain for experience snapshots. */
  matter?: MatterService | null;
  /** Agent lifecycle (verified installation chain) for construction resolution. */
  agentLifecycle?: AgentLifecycleService | null;
  /** Installed agent id pinned as the construction agent; required for the
   * construction resolver to bind. */
  constructionAgentId?: string;
  /** Agent-platform store (agent + workflow draft lookup for `products`). */
  agentPlatform?: AgentPlatformStore | null;
  /** Skill catalog (skill drafts for `products` and the `native` builder). */
  skills?: SkillService | null;
  /** Collaboration service (starter / canceller / receipts come together). */
  collaboration?: CollaborationService | null;
  /** Drafting capability for the native skill builder; null keeps the native
   * path refusing (no echo). */
  nativeSkillGenerator?: SkillDraftGenerator | null;
}

export function composeConversionPorts(
  authorities: ConversionPortAuthorities
): Pick<
  ConversionServiceDeps,
  | 'sources'
  | 'experience'
  | 'constructionAgents'
  | 'collaboration'
  | 'canceller'
  | 'receipts'
  | 'products'
  | 'native'
> {
  const constructionAgentId = authorities.constructionAgentId?.trim() ?? '';
  return {
    sources: authorities.artifacts ? createArtifactSourceResolver(authorities.artifacts) : null,
    experience: authorities.matter ? createMatterExperienceResolver(authorities.matter) : null,
    constructionAgents:
      authorities.agentLifecycle && constructionAgentId !== ''
        ? createAgentPlatformConstructionResolver(authorities.agentLifecycle, {
            constructionAgentId
          })
        : null,
    collaboration: authorities.collaboration
      ? createCollaborationStarter(authorities.collaboration)
      : null,
    canceller: authorities.collaboration
      ? createCollaborationCanceller(authorities.collaboration)
      : null,
    receipts: authorities.collaboration
      ? createCollaborationReceiptObserver(authorities.collaboration)
      : null,
    products: authorities.agentPlatform
      ? createCatalogProductWriter({
          agentPlatform: authorities.agentPlatform,
          skills: authorities.skills ?? null
        })
      : null,
    native: authorities.skills
      ? createSkillNativeBuilder(authorities.skills, {
          generate: authorities.nativeSkillGenerator ?? null
        })
      : null
  };
}

export { createAgentPlatformConstructionResolver } from './agent-platform-construction.js';
export type { AgentPlatformConstructionOptions } from './agent-platform-construction.js';
export { createArtifactSourceResolver } from './artifacts-sources.js';
export { createCatalogProductWriter } from './catalog-products.js';
export type { CatalogProductWriterDeps } from './catalog-products.js';
export {
  createCollaborationCanceller,
  createCollaborationReceiptObserver,
  createCollaborationStarter
} from './collaboration.js';
export { createMatterExperienceResolver } from './matter-experience.js';
export { createSkillNativeBuilder } from './skills-native.js';
export type { SkillDraftGenerator, SkillNativeBuilderOptions } from './skills-native.js';
export type { ConversionJob };
