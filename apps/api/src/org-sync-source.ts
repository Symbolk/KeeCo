import type { Pool } from 'pg';
import type { SecretsBox } from '@keeco/secrets';
import { OrgSyncError, type OrgSnapshot } from '@keeco/identity';

/** Read-only provider adapters. No configurable URL can receive provider credentials. */
export function orgSnapshotLoader(pool: Pool, secrets: SecretsBox) {
  return async (tenantId: string, provider: 'feishu' | 'dingtalk'): Promise<OrgSnapshot> => {
    const result = await pool.query<{
      client_id: string;
      client_secret_sealed: string;
      corp_id: string;
    }>(
      'SELECT client_id,client_secret_sealed,corp_id FROM enterprise_auth_settings WHERE tenant_id=$1 AND provider=$2 AND enabled=true',
      [tenantId, provider]
    );
    const settings = result.rows[0];
    if (!settings?.corp_id)
      throw new OrgSyncError(
        'org_provider_unavailable',
        'Enabled organization provider credentials are required',
        503
      );
    let credentials = settings;
    let secretPurpose = 'enterprise-auth-secret';
    // The enterprise binding remains mandatory. Only an entirely absent
    // tenant credential inherits the enabled, operator-managed Feishu app.
    if (provider === 'feishu' && !settings.client_id && !settings.client_secret_sealed) {
      const platform = await pool.query<{
        client_id: string;
        client_secret_sealed: string;
        corp_id: string;
      }>(
        "SELECT client_id,client_secret_sealed FROM platform_oauth_settings WHERE host_id='local' AND provider='feishu' AND enabled=true"
      );
      if (platform.rows[0]) {
        credentials = platform.rows[0];
        secretPurpose = 'platform-oauth-secret';
      }
    }
    if (!credentials.client_id || !credentials.client_secret_sealed)
      throw new OrgSyncError(
        'org_provider_unavailable',
        'Enabled organization provider credentials are required',
        503
      );
    const secret = secrets.decrypt(
      credentials.client_secret_sealed,
      new TextEncoder().encode(secretPurpose)
    );
    const signal = AbortSignal.timeout(60000);
    let requests = 0;
    const call = async (
      url: string,
      body?: unknown,
      token?: string
    ): Promise<Record<string, unknown>> => {
      if (++requests > 500)
        throw new OrgSyncError(
          'org_snapshot_too_large',
          'Organization snapshot exceeded request budget',
          503
        );
      const response = await fetch(url, {
        signal,
        redirect: 'error',
        method: body ? 'POST' : 'GET',
        headers: {
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      if (!response.ok)
        throw new OrgSyncError(
          'org_provider_unavailable',
          'Organization provider request failed',
          503
        );
      const data = (await response.json()) as Record<string, unknown>;
      if (
        (data['code'] !== undefined && data['code'] !== 0) ||
        (data['errcode'] !== undefined && data['errcode'] !== 0)
      )
        throw new OrgSyncError(
          'org_provider_unavailable',
          'Organization provider refused the directory request',
          503
        );
      return data;
    };
    const snapshot: OrgSnapshot = { externalOrgId: settings.corp_id, departments: [], users: [] };
    const users = new Map<string, OrgSnapshot['users'][number]>();
    if (provider === 'feishu') {
      const auth = await call(
        'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal',
        { app_id: credentials.client_id, app_secret: secret }
      );
      const token = auth['tenant_access_token'];
      if (typeof token !== 'string')
        throw new OrgSyncError('org_provider_unavailable', 'Provider token unavailable', 503);
      snapshot.departments.push({ id: '0', name: settings.corp_id, parentId: null });
      const departmentAliases = new Map<string, string>([['0', '0']]);
      let page = '';
      do {
        const data = (
          await call(
            `https://open.feishu.cn/open-apis/contact/v3/departments/0/children?department_id_type=open_department_id&fetch_child=true&page_size=50${page ? `&page_token=${encodeURIComponent(page)}` : ''}`,
            undefined,
            token
          )
        )['data'] as {
          items?: {
            open_department_id: string;
            department_id?: string;
            name: string;
            parent_department_id?: string;
          }[];
          has_more?: boolean;
          page_token?: string;
        };
        if (
          !data ||
          (!Array.isArray(data.items) && !(data.items === undefined && data.has_more === false))
        )
          throw new OrgSyncError('invalid_snapshot', 'Provider departments missing', 503);
        for (const item of data.items ?? []) {
          if (!item.open_department_id || typeof item.parent_department_id !== 'string')
            throw new OrgSyncError(
              'invalid_snapshot',
              'Provider department identity or parent missing',
              503
            );
          departmentAliases.set(item.open_department_id, item.open_department_id);
          if (item.department_id)
            departmentAliases.set(item.department_id, item.open_department_id);
          snapshot.departments.push({
            id: item.open_department_id,
            name: item.name,
            parentId: item.parent_department_id
          });
        }
        if (data.has_more && (!data.page_token || data.page_token === page))
          throw new OrgSyncError('invalid_snapshot', 'Provider pagination did not advance', 503);
        page = data.has_more ? data.page_token! : '';
      } while (page);
      for (const department of snapshot.departments) {
        if (department.parentId !== null) {
          const parentId = departmentAliases.get(department.parentId);
          if (!parentId)
            throw new OrgSyncError(
              'invalid_snapshot',
              'Provider department parent outside snapshot',
              503
            );
          department.parentId = parentId;
        }
      }
      for (const department of snapshot.departments) {
        page = '';
        do {
          const data = (
            await call(
              `https://open.feishu.cn/open-apis/contact/v3/users/find_by_department?department_id_type=open_department_id&user_id_type=open_id&department_id=${encodeURIComponent(department.id)}&page_size=50${page ? `&page_token=${encodeURIComponent(page)}` : ''}`,
              undefined,
              token
            )
          )['data'] as {
            items?: { open_id: string; email?: string; enterprise_email?: string; name: string }[];
            has_more?: boolean;
            page_token?: string;
          };
          if (
            !data ||
            (!Array.isArray(data.items) && !(data.items === undefined && data.has_more === false))
          )
            throw new OrgSyncError('invalid_snapshot', 'Provider users missing', 503);
          for (const item of data.items ?? []) {
            const user = users.get(item.open_id) ?? {
              id: item.open_id,
              email: item.enterprise_email || item.email || '',
              name: item.name,
              departmentIds: []
            };
            if (!user.departmentIds.includes(department.id)) user.departmentIds.push(department.id);
            users.set(item.open_id, user);
          }
          if (data.has_more && (!data.page_token || data.page_token === page))
            throw new OrgSyncError('invalid_snapshot', 'Provider pagination did not advance', 503);
          page = data.has_more ? data.page_token! : '';
        } while (page);
      }
    } else {
      const auth = await call(
        `https://oapi.dingtalk.com/gettoken?appkey=${encodeURIComponent(settings.client_id)}&appsecret=${encodeURIComponent(secret)}`
      );
      const token = auth['access_token'];
      if (typeof token !== 'string')
        throw new OrgSyncError('org_provider_unavailable', 'Provider token unavailable', 503);
      const rpc = (path: string, body: unknown) =>
        call(`https://oapi.dingtalk.com${path}?access_token=${encodeURIComponent(token)}`, body);
      snapshot.departments.push({ id: '1', name: settings.corp_id, parentId: null });
      for (let index = 0; index < snapshot.departments.length; index++) {
        const department = snapshot.departments[index]!;
        const children = (
          await rpc('/topapi/v2/department/listsub', { dept_id: Number(department.id) })
        )['result'];
        if (!Array.isArray(children))
          throw new OrgSyncError('invalid_snapshot', 'Provider departments missing', 503);
        for (const item of children as { dept_id: number; name: string; parent_id: number }[]) {
          if (snapshot.departments.some((d) => d.id === String(item.dept_id)))
            throw new OrgSyncError('invalid_snapshot', 'Provider department cycle', 503);
          snapshot.departments.push({
            id: String(item.dept_id),
            name: item.name,
            parentId: String(item.parent_id)
          });
        }
        let cursor = 0;
        for (;;) {
          const data = (
            await rpc('/topapi/v2/user/list', { dept_id: Number(department.id), cursor, size: 100 })
          )['result'] as {
            list?: { userid: string; email?: string; org_email?: string; name: string }[];
            has_more?: boolean;
            next_cursor?: number;
          };
          if (!data || !Array.isArray(data.list))
            throw new OrgSyncError('invalid_snapshot', 'Provider users missing', 503);
          for (const item of data.list) {
            const user = users.get(item.userid) ?? {
              id: item.userid,
              email: item.org_email || item.email || '',
              name: item.name,
              departmentIds: []
            };
            if (!user.departmentIds.includes(department.id)) user.departmentIds.push(department.id);
            users.set(item.userid, user);
          }
          if (!data.has_more) break;
          if (data.next_cursor === undefined || data.next_cursor === cursor)
            throw new OrgSyncError('invalid_snapshot', 'Provider pagination did not advance', 503);
          cursor = data.next_cursor;
        }
      }
    }
    snapshot.departments.sort((a, b) => a.id.localeCompare(b.id));
    snapshot.users = [...users.values()].sort((a, b) => a.id.localeCompare(b.id));
    for (const user of snapshot.users) user.departmentIds.sort();
    return snapshot;
  };
}
