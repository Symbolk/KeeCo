// Real installed runtimes with their existing login; isolated KeeCo database only.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
const evidence = '.local/external-agent-setup-live';
const { origin, dataRoot } = JSON.parse(await readFile(`${evidence}/host.json`, 'utf8'));
const boot = await fetch(`${origin}/api/v1/auth/local-default`, {
  method: 'POST',
  headers: { origin, 'content-type': 'application/json', 'x-keeco-local-bootstrap': '1' },
  body: '{}'
});
assert.equal(boot.status, 200);
const cookie = boot.headers.get('set-cookie').split(';')[0];
async function request(path, body) {
  const r = await fetch(`${origin}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { origin, cookie, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const v = await r.json();
  if (!r.ok) throw new Error(`${path}: ${r.status} ${v.error?.code}`);
  return v.data && !Array.isArray(v.data) ? v.data : v;
}
const report = { coordinatorModel: 'none', nativeConfiguration: true, tasks: [] };
try {
  const catalog = await request('/api/self/v1/models/default');
  assert.equal(catalog.available, false);
  for (const provider of ['codex', 'claude-code']) {
    const task = { provider };
    report.tasks.push(task);
    try {
      const setup = await request(`/api/v1/external-agents/${provider}/setup/check`, {});
      task.authentication = setup.authentication;
      assert.equal(setup.authMode, 'local');
      assert.equal(setup.authentication, 'signed-in');
      const capability = `external.${provider}.run`;
      const item = (await request('/api/v1/account/capability-authorizations')).capabilities.find(
        (c) => c.id === capability
      );
      await request('/api/v1/account/capability-settings', {
        capability,
        enabled: true,
        revision: item.settingsRevision
      });
      const draft = await request('/api/v1/session-drafts', {});
      const accepted = await request('/api/v1/session-inputs', {
        submissionToken: draft.submissionToken,
        kind: 'advance',
        externalAgent: provider,
        text: '请只回复 KEECO_NATIVE_OK。不要读取文件，不要调用工具，不要修改数据。'
      });
      const deadline = Date.now() + 240000;
      let run;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 1000));
        const runId = (await request(`/api/v1/sessions/${accepted.sessionId}`)).session.mainRunId;
        if (!runId) continue;
        run = (await request(`/api/v1/runs/${runId}`)).run;
        for (const approval of (await request(`/api/v1/runs/${runId}/approvals`)).approvals.filter(
          (a) => a.status === 'pending' && a.actionable
        )) {
          assert.equal(approval.capabilityId, capability);
          await request(`/api/v1/runs/${runId}/approvals/${approval.callId}`, {
            decision: 'approved',
            requestDigest: approval.requestDigest
          });
        }
        if (['succeeded', 'failed', 'canceled'].includes(run.status)) break;
      }
      task.status = run?.status;
      task.error = run?.error;
      const db = new DatabaseSync(join(dataRoot, 'data/keeco.sqlite3'), { readOnly: true });
      const receipt = db
        .prepare(
          'SELECT state,output FROM external_agent_calls WHERE provider=? ORDER BY rowid DESC LIMIT 1'
        )
        .get(provider);
      task.output = receipt?.output;
      assert.equal(receipt?.state, 'completed');
      assert.equal(receipt?.output, 'KEECO_NATIVE_OK');
      task.coordinatorModelCalls = db
        .prepare("SELECT count(*) AS n FROM agent_calls WHERE kind='model'")
        .get().n;
      assert.equal(task.coordinatorModelCalls, 0);
      db.close();
      assert.equal(run?.status, 'succeeded');
      console.log(`PASS ${provider}: native login, no KeeCo model, shared session approval`);
    } catch (error) {
      task.failure = String(error);
      console.log(`${provider}: ${task.failure}`);
    }
  }
} finally {
  if (report.tasks.some((t) => t.failure)) process.exitCode = 1;
  await writeFile(`${evidence}/native-tasks.json`, JSON.stringify(report, null, 2));
}
