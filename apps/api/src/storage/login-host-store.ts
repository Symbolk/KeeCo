export type LoginHostRow = Record<string, unknown> & {
  id: string;
  hostname: string;
  is_default: boolean;
};
export interface LoginHostReader {
  list(): Promise<LoginHostRow[]>;
  get(id: string): Promise<LoginHostRow | undefined>;
}
export interface LoginHostTransaction extends LoginHostReader {
  findHostname(hostname: string): Promise<LoginHostRow | undefined>;
  hasDefault(): Promise<boolean>;
  clearDefaults(): Promise<void>;
  insert(row: LoginHostRow): Promise<LoginHostRow>;
  update(id: string, row: LoginHostRow): Promise<LoginHostRow>;
}
export interface LoginHostStore extends LoginHostReader {
  within<T>(work: (tx: LoginHostTransaction) => Promise<T>): Promise<T>;
  resolveOAuthHostAlias(alias: string): Promise<string>;
  getOAuth(hostId: string, provider: string): Promise<Record<string, unknown> | undefined>;
  putOAuth(values: unknown[]): Promise<void>;
}
export const loginHostFields = [
  'id',
  'hostname',
  'display_name',
  'is_default',
  'password_enabled',
  'email_otp_enabled',
  'feishu_enabled',
  'dingtalk_enabled',
  'wecom_enabled',
  'smtp_host',
  'smtp_port',
  'smtp_username',
  'smtp_password_sealed',
  'smtp_from_address',
  'smtp_from_name',
  'smtp_use_tls'
] as const;
