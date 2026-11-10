/** Explicit host-owned bounded work, separate from ordinary full-output execution. */
export interface ModelCallBudget {
  readonly maxInputTokens: number;
  readonly maxOutputTokens: number;
  /** Billing allowance for all completion tokens, including provider reasoning.
   * Capacity mode may reserve the pinned model output capacity separately from
   * the requested generation limit; maxInputTokens then bounds joint usage.
   * Omission keeps strict per-request accounting. */
  readonly outputReservationTokens?: number;
  /** Reserve the entire pinned provider context capacity when pre-counting is
   * unavailable. This is a spending reservation, never an input token count. */
  readonly inputAccounting?: 'precount' | 'capacity-reservation';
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
    budget.maxOutputTokens < 1 ||
    (budget.outputReservationTokens !== undefined &&
      (budget.inputAccounting !== 'capacity-reservation' ||
        !Number.isSafeInteger(budget.outputReservationTokens) ||
        budget.outputReservationTokens < budget.maxOutputTokens)) ||
    (budget.inputAccounting !== undefined &&
      !['precount', 'capacity-reservation'].includes(budget.inputAccounting))
  )
    throw new ModelCallBudgetError('model_call_budget_invalid');
}
