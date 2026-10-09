/** Explicit host-owned bounded work, separate from ordinary full-output execution. */
export interface ModelCallBudget {
  readonly maxInputTokens: number;
  readonly maxOutputTokens: number;
}
export class ModelCallBudgetError extends Error {
  constructor(
    readonly code:
      | 'model_call_budget_invalid'
      | 'model_call_budget_unverifiable'
      | 'model_call_input_budget_exceeded'
      | 'model_call_budget_changed'
      | 'model_call_budget_protocol_unsupported'
  ) {
    super(code);
  }
}
export function validateModelCallBudget(budget: ModelCallBudget): void {
  if (
    !Number.isSafeInteger(budget.maxInputTokens) ||
    budget.maxInputTokens < 1 ||
    !Number.isSafeInteger(budget.maxOutputTokens) ||
    budget.maxOutputTokens < 1
  )
    throw new ModelCallBudgetError('model_call_budget_invalid');
}
