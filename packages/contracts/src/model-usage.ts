/** Quantities are decimal strings; monetary calculations never use floating point. */
export interface ModelUnitUsage {
  unit: 'request' | 'image' | 'character' | 'audio-second' | 'video-second' | 'search-unit';
  quantity: string;
}

/** A single metered request. Null counts and prices mean the source did not report them. */
export interface ModelUsageHistoryRow {
  id: string;
  createdAt: string;
  providerLabel: string | null;
  modelLabel: string | null;
  totalTokens: number | null;
  costDecimal: string | null;
  currency: string | null;
}

export interface ModelUsageHistoryQuery {
  provider?: string | undefined;
  model?: string | undefined;
  before?: string;
  beforeId?: string;
}

export interface ModelUsageHistoryPage {
  rows: ModelUsageHistoryRow[];
  providers: { value: string; label: string | null }[];
  models: { value: string; label: string | null }[];
  next: { before: string; beforeId: string } | null;
}
