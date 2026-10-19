export class MonthlyBudgetError extends Error {
  publicDetails?: { requestId: string };
  constructor(
    readonly code: string,
    readonly httpStatus = code === 'monthly_quota_exceeded' ? 402 : 429
  ) {
    super(code);
  }
}
