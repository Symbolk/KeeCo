import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import WebSocket from 'ws';
import { newEntityId } from '@keeco/ids';
import { accountCookie, accountWorld, managementCookie } from './helpers/account-world.js';
import { ASR_STREAM_PROTOCOL } from '../apps/api/src/asr.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

it.skipIf(!existsSync(process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'))(
  'requires an explicit, current enterprise designation and a separate live model grant for Web recording',
  async () => {
    const { app, pool } = await accountWorld(cleanup, 'bound_speech', {
      secrets: { masterKey: randomBytes(32).toString('base64') }
    });
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    const password = randomBytes(24).toString('base64url') + 'aA1!';
    async function org(name: string) {
      const id = newEntityId();
      await pool.query(
        "INSERT INTO identity_tenants(id,name,kind,status) VALUES($1,$2,'organization','active')",
        [id, name]
      );
      return id;
    }
    async function member(tenant: string, role: string, email: string) {
      const r = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email, password }
      });
      expect(r.statusCode).toBe(201);
      const id = newEntityId();
      await pool.query(
        "INSERT INTO identity_users(id,tenant_id,email,display_name,status,roles,password_hash,created_at,updated_at) VALUES($1,$2,$3,'Voice','active',$4,'!',now(),now())",
        [id, tenant, email, JSON.stringify([role])]
      );
      await pool.query(
        'INSERT INTO identity_user_roles(user_id,role_id) SELECT $1,id FROM identity_roles WHERE code=$2 AND NOT deleted',
        [id, role]
      );
      await pool.query(
        'INSERT INTO identity_account_memberships(user_id,account_id,tenant_id) VALUES($1,$2,$3)',
        [id, r.json().accountId, tenant]
      );
      return { id, cookie: accountCookie(r) };
    }
    const enterprise = await org('语音一组'),
      other = await org('语音二组');
    const admin = await member(enterprise, 'tenant_admin', 'admin@example.test');
    const user = await member(enterprise, 'member', 'voice@example.test');
    const outside = await member(other, 'tenant_admin', 'another@example.test');
    const manage = await managementCookie(app, admin.cookie, password, enterprise);
    const otherManage = await managementCookie(app, outside.cookie, password, other);
    async function api(
      cookie: string,
      url: string,
      status: number,
      payload?: Record<string, unknown>,
      management = false
    ) {
      const r = await app.inject({
        method: payload ? 'POST' : 'GET',
        url,
        headers: {
          cookie,
          origin: 'http://localhost',
          ...(management ? { 'X-KeeCo-Credential-Audience': 'management' } : {})
        },
        ...(payload ? { payload } : {})
      });
      expect(r.statusCode, JSON.stringify({ status: r.statusCode, error: r.json()?.error })).toBe(
        status
      );
      return r.json().data ?? r.json();
    }
    const settings = '/api/v1/settings/enterprise-speech-model';
    // The isolated API listens for HTTP. A real TLS connection to its port must fail before credentials or audio can be sent.
    const provider = await api(
      manage,
      '/api/v1/model-providers',
      201,
      {
        providerKey: 'speech',
        name: '测试语音',
        baseUrl: origin.replace('http:', 'https:'),
        apiKey: randomBytes(24).toString('hex')
      },
      true
    );
    const model = await api(
      manage,
      '/api/v1/models',
      201,
      {
        providerId: provider.id,
        modelId: 'speech',
        upstreamModelId: 'paraformer-realtime-v2',
        name: '测试实时语音',
        protocol: 'dashscope.asr.realtime'
      },
      true
    );
    expect(
      (await api(manage, settings, 200, undefined, true)).options.map(
        (o: { modelId: string }) => o.modelId
      )
    ).toContain(model.id);
    await api(otherManage, settings, 400, { modelId: model.id }, true);
    await api(manage, settings, 200, { modelId: model.id }, true);
    expect((await api(manage, settings, 200, undefined, true)).modelId).toBe(model.id);
    const list = async (cookie: string) =>
      (await api(cookie, '/api/self/v1/asr-models', 200)).models;
    const selection = new URLSearchParams({ modelId: model.id, enterpriseBinding: '1' });
    const record = (cookie: string, query = selection.toString()) =>
      new Promise<string>((resolve, reject) => {
        const ws = new WebSocket(
          origin.replace('http:', 'ws:') + '/api/self/v1/asr-stream?' + query,
          ASR_STREAM_PROTOCOL,
          { origin, headers: { cookie } }
        );
        const timeout = setTimeout(() => {
          ws.terminate();
          reject(new Error('stream timed out'));
        }, 8000);
        ws.once('message', (data) => {
          const frame = JSON.parse(data.toString());
          clearTimeout(timeout);
          ws.close();
          resolve(frame.message ?? frame.type);
        });
        ws.once('error', (error) => {
          clearTimeout(timeout);
          reject(error);
        });
      });
    const traces = async () =>
      (
        await pool.query(
          'SELECT tenant_id,user_id,status,error_reason,response_snapshot FROM request_traces WHERE model_catalog_id=$1 ORDER BY created_at',
          [model.id]
        )
      ).rows;
    expect(await list(user.cookie)).toEqual([]);
    expect(await record(user.cookie)).toMatch(/不可用|授权/);
    expect(await record(user.cookie, 'tid=' + enterprise)).toBe('流式语音识别未配置');
    expect(await traces()).toHaveLength(0);
    const grant = await api(
      manage,
      '/api/v1/model-grants',
      201,
      { modelCatalogId: model.id, scope: 'user', subjectId: user.id },
      true
    );
    expect(await list(user.cookie)).toMatchObject([
      { modelId: model.id, enterpriseBinding: '语音一组' }
    ]);
    expect(await list(outside.cookie)).toEqual([]);
    expect(await record(outside.cookie)).toMatch(/不可用|授权/);
    expect(await record(user.cookie)).toBe('语音识别上游连接失败。');
    expect(await traces()).toMatchObject([
      {
        tenant_id: enterprise,
        user_id: user.id,
        status: 'failed',
        error_reason: 'asr_upstream_unavailable'
      }
    ]);
    await api(manage, settings, 200, { modelId: null }, true);
    expect(await list(user.cookie)).toMatchObject([{ modelId: model.id }]);
    expect((await list(user.cookie))[0]).not.toHaveProperty('enterpriseBinding');
    expect(await record(user.cookie)).toMatch(/不可用|授权/);
    expect(await traces()).toHaveLength(1);
    // Existing direct selections still use their own live grant.
    expect(await record(user.cookie, 'modelId=' + model.id)).toBe('语音识别上游连接失败。');
    await api(manage, settings, 200, { modelId: model.id }, true);
    await api(manage, '/api/v1/model-grants/delete?id=' + grant.id, 200, {}, true);
    expect(await list(user.cookie)).toEqual([]);
    expect(await record(user.cookie)).toMatch(/不可用|授权/);
    expect(await traces()).toHaveLength(2);
  },
  90000
);
