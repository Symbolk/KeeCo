/** Public choice requests; entity identities and candidate keys are issued by the backend. */
export interface HumanDecisionView {
  id: string;
  runId: string;
  point: 'agent.turn.complete' | 'agent.failure.recover';
  digest: string;
  candidates: string[];
  status: 'pending' | 'answered' | 'consumed' | 'expired' | 'cancelled';
  requestedAt: string;
  expiresAt: string;
  choice: string | null;
  answeredAt: string | null;
  answeredBy: string | null;
  context: string;
}
export interface HumanDecisionPreferences {
  completion: 'automatic' | 'human';
  recovery: 'automatic' | 'human';
  revision: number;
}

export interface AutomaticDecisionView {
  id: string;
  point: string;
  choice: string | null;
  status: string;
  requestedAt: string;
}
