/** Task-local model summary, not trusted authorization or personal memory. */
export interface AuthoringRequirementsView {
  summary: string;
  constraints: string[];
  openQuestions: string[];
  declined: string[];
  assumptions: string[];
}
