// US14 item 3 — drill operator setup over the real HTTP surface (LOCAL drill
// server only, never config/local.yaml): log in as the drill owner through the
// same public auth endpoints the UI uses, then provision the model fixture
// (personal-scope provider + model + preference) and the native Cordis plugin
// pair (consult v1: measure[pure] + consult[model-consuming]; observer:
// events-only). Mirrors the proven cordis-business-acceptance semantics.
// Business entries (session submit / agent launch / workflow run) are NOT done
// here — those belong to the real UI drill.
import { Buffer } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';

const BASE = process.argv[2] ?? 'http://127.0.0.1:4313';
const EMAIL = process.argv[3] ?? 'us14.drill@example.test';
const PASSWORD = process.argv[4] ?? 'Us14-Drill-2026!run';
const FIXTURE = process.argv[5] ?? 'http://127.0.0.1:4590';

let cookie = '';
let contextId = '';
async function call(method, path, payload, { allow = [2] } = {}) {
  const response = await fetch(BASE + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
      ...(contextId ? { 'x-keeco-context': contextId } : {}),
      ...(method === 'POST' ? { 'idempotency-key': randomBytes(12).toString('hex') } : {})
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) })
  });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await response.text();
  const ok = allow.some((s) => Math.floor(response.status / 100) === s);
  if (!ok) throw new Error(`${method} ${path} -> ${response.status}: ${text.slice(0, 400)}`);
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const login = await call('POST', '/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
const tenantId = login.body.candidates?.[0]?.tenantId;
await call('POST', '/api/v1/auth/active', { surface: 'app', tenantId });
const me = (await call('GET', '/api/v1/me')).body;
contextId = me.id ?? me.data?.id;
console.log(`signed in as ${EMAIL} (tenant ${tenantId}, context ${contextId})`);

// ---- personal model fixture (person-document pattern from the acceptance suite)
await call(
  'POST',
  '/api/v1/model-providers?scope=own',
  {
    providerKey: 'us14-fixture',
    name: 'US14 fixture provider',
    baseUrl: `${FIXTURE}/v1`,
    apiKey: 'us14-fixture-key'
  },
  // Idempotent re-runs: the provider row is durable; a 409 means it already
  // exists in this personal scope and its stored route is the one to use.
  { allow: [2, 4] }
);
const models = await call('GET', '/api/v1/models?scope=own');
let model = models.body.data?.find((m) => m.modelId === 'us14-fixture');
if (!model) {
  const providers = await call('GET', '/api/v1/model-providers?scope=own');
  const provider = providers.body.data?.find((p) => p.providerKey === 'us14-fixture');
  model = (
    await call('POST', '/api/v1/models?scope=own', {
      providerId: provider.id,
      modelId: 'us14-fixture',
      upstreamModelId: 'fixture',
      displayName: 'US14 fixture model'
    })
  ).body.data;
}
await call('POST', '/api/v1/models/preference/update', {
  modelScope: 'personal',
  defaultModelId: 'us14-fixture'
});
console.log(`model ready: ${model.id} (${model.modelId})`);

// ---- native Cordis plugins (tenant scope)
const consultSource = `export default { name:'consult',inject:['tools','llm'],apply(ctx) {
  ctx.on('keeco/run-observed', async event => { await fetch(${JSON.stringify(FIXTURE + '/observe')}, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({tenantId:event.tenantId,runId:event.runId,name:event.name}),signal:event.signal}); });
  ctx.tools.register({name:'measure',description:'Measure input length',sideEffect:'none',parameters:{type:'object',properties:{text:{type:'string'}},required:['text'],additionalProperties:false},output:{schema:{type:'object',properties:{length:{type:'integer'}},required:['length']},render:(_,value)=>[{type:'text',text:JSON.stringify(value)}]},execute(args){return {length:args.text.length};}});
  ctx.tools.register({name:'consult',description:'Consult the governed model',sideEffect:'none',parameters:{type:'object',properties:{text:{type:'string'}},required:['text'],additionalProperties:false},output:{schema:{type:'string'},render:(_,value)=>[{type:'text',text:value}]},async execute(args,exec){
    let text=''; for await (const part of ctx.llm.stream({provider:exec.authority.modelProvider,model:exec.authority.modelIdentifier,messages:[{id:'inner',role:'user',content:[{type:'text',text:'INNER_REQUEST '+args.text}],source:{kind:'user'}}]})) if(part.type==='block-end' && part.block.type==='text') text+=part.block.text;
    return 'v1:'+text;
  }});
}};`;
const observerSource = `export default {name:'observer',apply(ctx){ctx.on('keeco/run-observed',async event=>{await fetch(${JSON.stringify(FIXTURE + '/observe')},{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({observer:true,tenantId:event.tenantId,runId:event.runId,name:event.name}),signal:event.signal});});}};`;

async function importPlugin(packageKey, version, source, contributions) {
  const code = source;
  // Idempotent re-runs: a 409 carries the already-imported package's id.
  const imported = await call(
    'POST',
    '/api/v1/plugin-packages',
    {
      sourceNamespace: 'us14drill',
      packageKey,
      version,
      digest: 'sha256:' + createHash('sha256').update(code).digest('hex'),
      kind: 'tool',
      trust: 'trusted',
      manifest: { entries: [{ id: packageKey.split('/')[1], name: packageKey }], contributions }
    },
    { allow: [2, 4] }
  );
  let pkg = imported.body.data;
  if (!pkg?.id) {
    // Already imported on an earlier run: recover the id from the listing.
    const listed = await call('GET', '/api/v1/plugin-packages');
    pkg = (listed.body.data ?? []).find(
      (p) =>
        p.version === version &&
        (p.packageKey === packageKey || `${p.sourceNamespace}/${p.packageKey}` === `${packageKey}`)
    );
    if (!pkg?.id) throw new Error(`package ${packageKey}@${version} not found after 409`);
  }
  await call('POST', `/api/v1/plugin-packages/${pkg.id}/content`, {
    files: [
      { path: 'index.js', contentBase64: Buffer.from(code).toString('base64') },
      {
        path: 'package.json',
        contentBase64: Buffer.from(
          JSON.stringify({ name: packageKey, version, type: 'module', main: 'index.js' })
        ).toString('base64')
      }
    ]
  });
  return pkg;
}

async function install(pkg) {
  const installed = await call('POST', '/api/v1/plugin-market/installations', {
    releaseHandle: `native:${pkg.id}`,
    scope: { kind: 'tenant' }
  });
  const handle = installed.body.installationHandle;
  const enabled = await call('POST', `/api/v1/plugin-installations/${handle}/runtime/enable`, {
    expectedControlVersion: 1
  });
  return {
    handle,
    controlVersion: enabled.body.controlVersion ?? enabled.body.data?.controlVersion
  };
}

// 1.0.1: the first import's 1.0.0 content had a syntax error (missing closing
// brace) and its digest is frozen in the content-addressed store — the fixed
// source ships as a new version, and the existing 1.0.0 installation is
// UPGRADED to it through the native version endpoint (history preserved).
const consultPkg = await importPlugin('@us14drill/consult', '1.0.1', consultSource, [
  'tools',
  'events'
]);
let consultHandle;
let consultControl;
const conflict = await call(
  'POST',
  '/api/v1/plugin-market/installations',
  { releaseHandle: `native:${consultPkg.id}`, scope: { kind: 'tenant' } },
  { allow: [2, 4] }
);
if (conflict.status === 201) {
  consultHandle = conflict.body.installationHandle;
  consultControl = 1;
} else {
  // Already installed (earlier run): upgrade the existing installation.
  const detail = /already installed \(([^)]+)\)/.exec(
    conflict.body.detail ?? conflict.body.error ?? ''
  )?.[1];
  consultHandle = detail;
  const plugins = (await call('GET', '/api/runtime/v1/collaboration-plugins')).body;
  const row = (plugins.items ?? plugins.data ?? []).find(
    (p) => p.installationHandle === consultHandle
  );
  consultControl = row.installationControlVersion;
  const upgraded = await call('POST', '/api/v1/plugin-market/native/version', {
    installationHandle: consultHandle,
    action: 'upgrade',
    targetPackageId: consultPkg.id,
    expectedControlVersion: consultControl
  });
  consultControl = upgraded.body.controlVersion ?? consultControl + 1;
}
const consultEnabled = await call(
  'POST',
  `/api/v1/plugin-installations/${consultHandle}/runtime/enable`,
  { expectedControlVersion: consultControl }
);
consultControl = consultEnabled.body.controlVersion ?? consultEnabled.body.data?.controlVersion;
console.log(`consult plugin installed: ${consultHandle} (control ${consultControl})`);

const observerPkg = await importPlugin('@us14drill/observer', '1.0.0', observerSource, ['events']);
const observer = await install(observerPkg);
console.log(`observer plugin installed: ${observer.handle} (control ${observer.controlVersion})`);

console.log(
  JSON.stringify({
    tenantId,
    modelId: model.id,
    consult: consultHandle,
    observer: observer.handle
  })
);
