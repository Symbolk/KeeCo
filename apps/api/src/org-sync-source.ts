import type { Pool } from 'pg';
import type { SecretsBox } from '@keeco/secrets';
import { OrgSyncError, type OrgSnapshot } from '@keeco/identity';

/** Read-only provider adapters. No configurable URL can receive provider credentials. */
export function orgSnapshotLoader(pool: Pool, secrets: SecretsBox) {
  return async (
    tenantId: string,
    provider: 'feishu' | 'dingtalk',
    loginHostname?: string
  ): Promise<OrgSnapshot> => {
    const result = await pool.query<{
      client_id: string;
      client_secret_sealed: string;
      corp_id: string;
      tenant_name: string;
    }>(
      `SELECT e.client_id,e.client_secret_sealed,e.corp_id,t.name AS tenant_name FROM enterprise_auth_settings e JOIN identity_tenants t ON t.id=e.tenant_id WHERE e.tenant_id=$1 AND e.provider=$2 AND e.enabled=true`,
      [tenantId, provider]
    );
    const settings = result.rows[0];
    if (!settings?.corp_id)
      throw new OrgSyncError(
        'org_provider_unavailable',
        '请先在企业集成中启用并绑定飞书或钉钉企业标识。',
        503
      );
    let credentials = settings;
    let secretPurpose = 'enterprise-auth-secret';
    // The enterprise binding remains mandatory. Only an entirely absent
    // tenant credential inherits the enabled, operator-managed Feishu app.
    if (provider === 'feishu' && !settings.client_id && !settings.client_secret_sealed) {
      let hostname = '';
      try {
        hostname = new URL(`http://${loginHostname ?? ''}`).hostname.toLowerCase();
      } catch {
        /* unavailable */
      }
      const platform = await pool.query<{
        client_id: string;
        client_secret_sealed: string;
        corp_id: string;
      }>(
        `SELECT o.client_id,o.client_secret_sealed FROM platform_login_hosts h JOIN platform_oauth_settings o ON o.host_id=h.id WHERE h.hostname=$1 AND h.feishu_enabled=true AND o.provider='feishu' AND o.enabled=true`,
        [hostname]
      );
      if (platform.rows[0]) {
        credentials = { ...settings, ...platform.rows[0] };
        secretPurpose = 'platform-oauth-secret';
      }
    }
    if (!credentials.client_id || !credentials.client_secret_sealed)
      throw new OrgSyncError(
        'org_provider_unavailable',
        '当前登录域名未配置可用的飞书应用凭据，请在平台登录 Host 配置中启用并填写 App ID 和 App Secret；企业独立凭据必须完整。',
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
      snapshot.departments.push({
        id: '0',
        name: settings.tenant_name || settings.corp_id,
        parentId: null
      });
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
          if (!item.name?.trim())
            throw new OrgSyncError(
              'org_directory_fields_missing',
              '飞书未返回部门名称，请为应用开通获取部门基础信息权限并发布版本。',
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
            if (!item.name?.trim())
              throw new OrgSyncError(
                'org_directory_fields_missing',
                '飞书未返回用户姓名，请为应用开通获取用户基本信息权限并发布版本。',
                503
              );
            if (!(item.enterprise_email || item.email)?.trim())
              throw new OrgSyncError(
                'org_directory_fields_missing',
                '飞书通讯录有成员缺少邮箱，无法安全关联账号；请检查邮箱字段权限并补全成员邮箱。',
                503
              );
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
      snapshot.departments.push({
        id: '1',
        name: settings.tenant_name || settings.corp_id,
        parentId: null
      });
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
