import type { AuthoringRequirementsView } from './authoring-requirements.js';
/** Neutral conversation projection. Plugin implementation and domain snapshots
 * stay on the server; this contract grants no execution authority. */
export interface SessionCreatorCommand {
  i18n?: import('./asset-localization.js').AssetI18n | undefined;
  id: string;
  command: string;
  name: string;
  description: string;
}

export interface SessionCreationView {
  requirements?: AuthoringRequirementsView;
  reviewChoice?: { decision: 'keep_draft' | 'continue_refining'; at: string };
  id: string;
  command: string;
  version: number;
  state: string;
  failure?: string;
  resumable?: boolean;
  repairs?: {
    id: string;
    artifactKey: string;
    status: string;
    instructionBefore: string;
    instructionAfter?: string;
    hypothesis?: string;
    detail?: string;
  }[];
  artifacts: {
    key: string;
    kind: 'agent' | 'skill';
    entityId: string;
    i18n?: import('./asset-localization.js').AssetI18n | undefined;
    name: import('./asset-localization.js').AssetText;
    summary: import('./asset-localization.js').AssetText;
    instruction: string;
    updatesExisting?: boolean;
    sandbox?: boolean;
    research?: import('./research.js').AgentResearch;
    authoringExecution?: import('./authoring-execution.js').AuthoringExecution;
    skillBindings?: { id: string; revisionId: string }[];
    references?: { title: string; content: string }[];
    dependencies: string[];
    testProgress?: {
      exampleIndex: number;
      total: number;
      completed: number;
      phase: 'executing' | 'evaluating' | 'completed';
      detail?: string;
      startedAt: string;
      updatedAt: string;
    };
    benchmark?: {
      progress?: import('./evaluation.js').EvaluationProgressView;
      evidence?: import('./evaluation.js').EvaluationEvidenceLink[];
      name: string;
      noSkillScore?: number;
      developmentScore?: number;
      finalScore?: number;
      passed?: boolean;
      evidenceIds: string[];
      limitations: string[];
    };
    tests: {
      input: string;
      expectation: string;
      output?: string;
      passed?: boolean;
      detail?: string;
    }[];
    publication?: { revisionId: string; activated: boolean };
  }[];
  confirmation?: {
    id: string;
    artifactKeys?: string[];
    digest: string;
    expiresAt: string;
    accepted: boolean;
    humanText?: string;
  };
}
