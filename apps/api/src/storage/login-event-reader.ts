export interface LoginEventFilter {
  method?: string;
  outcome?: string;
  surface?: string;
  user_id?: string;
  search?: string;
  from?: string;
  to?: string;
  sort: string;
  order: 'ASC' | 'DESC';
  page: number;
  pageSize: number;
}
export interface LoginEventReader {
  loginEvents(
    tenantId: string,
    filter: LoginEventFilter
  ): Promise<{ data: Record<string, unknown>[]; total: number }>;
}
