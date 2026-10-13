import { type BusinessPrincipal } from './types.js';

export type MatterFactKind = 'date' | 'text' | 'number' | 'decision' | 'constraint' | 'todo';

export type MatterFactValidity =
  'candidate' | 'effective' | 'pending_verification' | 'superseded' | 'revoked' | 'expired';

export interface MatterFact {
  id: string;
  tenantId: string;
  matterId: string;
  kind: MatterFactKind;
  key: string;
  value: unknown;
  summary: string;
  sourceRef: string;
  occurredAt: Date;
  recordedAt: Date;
  revision: number;
  validity: MatterFactValidity;
  supersedes: string;
  recordedBy: BusinessPrincipal;
}

export function effectiveMatterFacts(facts: MatterFact[]): MatterFact[] {
  return facts.filter(
    (fact) => fact.validity === 'effective' || fact.validity === 'pending_verification'
  );
}
