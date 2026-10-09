import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 3 — LIVE business flow through the plugin market, as
// the operator actually uses it: import and admit a release, browse the
// catalog, cut an install plan, resolve + publish a subject selection over
// seeded offer/policy rows (the documented producer contract; the
// projection worker is a later slice), read it back bound, and preview the
// composition. Every step runs against the assembled stack over the shared
// dev database; each run uses fresh unique keys, so the flow is repeatable
// and the data it creates is the honest usage record.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//   KEECO_P19_SEED_SQL="postgres://…/keeco" (optional; skips seeding when absent) \
//     node scripts/acceptance/p19-live-batch3-market-flows.mjs \
//       --url http://127.0.0.1:4312 --email market-root@keeco.local

import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const url = flag('url', 'http://127.0.0.1:4312');
const email = flag('email', 'market-root@keeco.local');
const password = process.env['KEECO_P19_PASSWORD'];
if (!password) {
  console.error('KEECO_P19_PASSWORD is required (dev system admin password)');
  process.exit(2);
}
const httpFetch = globalThis.fetch;
const runKey = randomUUID().slice(0, 8);
const digestOf = (value) =>
  `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};

async function call(method, path, cookie, body, headers = {}) {
  const response = await httpFetch(`${url}${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    // status-only assertions still apply
  }
  return { status: response.status, json };
}

const login = await httpFetch(`${url}/api/v1/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email, password })
});
const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
if (login.status !== 200 || cookie === '') {
  fail(`login: ${login.status}`);
  process.exit(1);
}

// ---- seed the offer + subject policy (documented producer contract)
const seedUrl = process.env['KEECO_P19_SEED_SQL'];
if (seedUrl) {
  const client = new pg.Client({ connectionString: seedUrl });
  await client.connect();
  const offerId = `offer-${runKey}`;
  const revisionId = `rev-${runKey}`;
  const offerDigest = digestOf({ offerId, revisionId, runKey });
  const display = {
    name: 'Flow Offer',
    summary: 'batch3',
    providerName: 'KeeCo',
    icon: '',
    abilities: [],
    labels: {}
  };
  const offerDocument = {
    schemaVersion: 'v1',
    ref: { offerId, revisionId, digest: offerDigest },
    source: 'system',
    visibility: { scope: 'tenant', tenantId: 'local' },
    contract: 'harness.model.v1',
    assemblyClass: 'structural',
    display,
    interface: { protocol: 'builtin', interfaceSchemaDigest: 'sha256:0', allowedOperations: [] },
    binding: {
      bindingId: `bind-${runKey}`,
      authority: { kind: 'platform', scopeId: 'local', grantId: 'seed' },
      resourceRef: 'seed',
      sourceRevisionId: revisionId,
      sourceRevisionDigest: offerDigest,
      configurationDigest: 'sha256:0',
      permissionProfileRef: 'seed'
    },
    provider: {
      authorityKind: 'platform',
      scopeId: 'local',
      id: 'seed',
      revisionId,
      revisionDigest: offerDigest
    },
    contributions: [],
    dependencies: []
  };
  const policyId = `policy-${runKey}`;
  const policyRevision = `prev-${runKey}`;
  const policyDigest = digestOf({ policyId, runKey });
  const policyDocument = {
    schemaVersion: 'v1',
    ref: { policyId, revisionId: policyRevision, digest: policyDigest },
    consumerKind: 'agent',
    slots: [
      {
        slotId: 'model',
        contract: 'harness.model.v1',
        assemblyClass: 'structural',
        minSelections: 1,
        maxSelections: 1,
        defaults: [{ offerId, revisionId, digest: offerDigest }],
        runtimeAttachable: true
      }
    ],
    conflictRules: [],
    dependencyRules: []
  };
  await client.query(
    `INSERT INTO plugin_market_offers (tenant_id, offer_id, source, contract, assembly_class, display, latest_revision_id, latest_digest)
     VALUES ('local', $1, 'system', 'harness.model.v1', 'structural', $2, $3, $4)`,
    [offerId, JSON.stringify(display), revisionId, offerDigest]
  );
  await client.query(
    `INSERT INTO plugin_market_offer_revisions (tenant_id, offer_id, revision_id, digest, document)
     VALUES ('local', $1, $2, $3, $4)`,
    [offerId, revisionId, offerDigest, JSON.stringify(offerDocument)]
  );
  await client.query(
    `INSERT INTO plugin_market_policies (tenant_id, subject_kind, subject_id, policy_id, revision_id, digest, document)
     VALUES ('local', 'agent', $1, $2, $3, $4, $5)`,
    [`agent-${runKey}`, policyId, policyRevision, policyDigest, JSON.stringify(policyDocument)]
  );
  await client.end();
  console.log(`seeded offer ${offerId} + policy ${policyId}`);
} else {
  console.error('KEECO_P19_SEED_SQL is required (seed connection for the producer-contract rows)');
  process.exit(2);
}

// ---- the live flow
const packageKey = `flow-pkg-${runKey}`;
const imported = await call(
  'POST',
  '/api/v1/plugin-market/imports',
  cookie,
  {
    release: {
      schemaVersion: 'tlaic.plugin.release/v1',
      version: '1.0.0',
      product: { packageKey, name: 'Flow Package', summary: 'batch3 live flow' }
    },
    sourceNamespace: 'enterprise',
    admit: true
  },
  { 'idempotency-key': `flow-imp-${runKey}` }
);
if (imported.status !== 200 || imported.json['decision'] !== 'approved') {
  fail(`imports: ${imported.status}`);
}

const catalog = await call('GET', '/api/v1/plugin-market/catalog', cookie);
const seen = (catalog.json['items'] ?? []).some(
  (doc) => doc['product']?.['packageKey'] === packageKey
);
if (catalog.status !== 200 || !seen) fail(`catalog shows the imported package`);

const entry = await call(
  'GET',
  `/api/v1/plugin-market/catalog/entry?sourceNamespace=enterprise&packageKey=${packageKey}`,
  cookie
);
if (entry.status !== 200 || entry.json['found'] !== true) fail(`catalog/entry found`);

const plan = await call('POST', '/api/v1/plugin-market/install-previews', cookie, {
  sourceNamespace: 'enterprise',
  packageKey,
  releaseDigest: imported.json['releaseDigest']
});
if (plan.status !== 200 || !String(plan.json['planRef']).startsWith('plan-')) {
  fail(`install-previews: ${plan.status}`);
}

const preview = await call('POST', '/api/v1/plugin-market/selections/preview', cookie, {
  subject: { kind: 'agent', id: `agent-${runKey}` },
  policy: {
    policyId: `policy-${runKey}`,
    revisionId: `prev-${runKey}`,
    digest: digestOf({ policyId: `policy-${runKey}`, runKey })
  },
  slots: []
});
if (preview.status !== 200) fail(`selections/preview: ${preview.status}`);
else {
  const slots = preview.json['selection']['slots'] ?? [];
  if (slots[0]?.['selections']?.[0]?.['reason'] !== 'default')
    fail('preview: default resolution missing');
}

const publish = await call(
  'POST',
  '/api/v1/plugin-market/selections',
  cookie,
  {
    subject: { kind: 'agent', id: `agent-${runKey}` },
    policy: {
      policyId: `policy-${runKey}`,
      revisionId: `prev-${runKey}`,
      digest: digestOf({ policyId: `policy-${runKey}`, runKey })
    },
    slots: []
  },
  { 'idempotency-key': `flow-sel-${runKey}` }
);
if (publish.status !== 201 || publish.json['binding']?.['generation'] !== 1) {
  fail(`selections publish: ${publish.status}`);
}

const detail = await call(
  'GET',
  `/api/v1/plugin-market/selections/detail?subjectKind=agent&subjectId=agent-${runKey}`,
  cookie
);
if (detail.status !== 200 || detail.json['binding']?.['generation'] !== 1) {
  fail(`selections/detail: ${detail.status}`);
}

const composition = await call('POST', '/api/v1/plugin-market/compositions/preview', cookie, {
  subject: { kind: 'agent', id: `agent-${runKey}` },
  selection: publish.json['selection']
});
if (composition.status !== 200 || typeof composition.json['compositionDigest'] !== 'string') {
  fail(`compositions/preview: ${composition.status}`);
}

const installable = await call('GET', '/api/v1/plugin-market/installable', cookie);
const listed = (installable.json['data'] ?? []).some((row) => row['packageKey'] === packageKey);
if (installable.status !== 200 || !listed) fail('installable lists the admitted package');

if (failures > 0) {
  console.error(`P19 batch 3: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 3: live market flow complete against ${url} (run ${runKey})`);
