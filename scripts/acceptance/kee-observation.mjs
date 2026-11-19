// Run the normal personal host with disposable owner data and an actual GLM-5.3 model.
// Supply absolute paths for KEECO_ACCEPTANCE_DATA_ROOT, KEECO_ACCEPTANCE_UI_DIRECTORY
// and KEECO_ACCEPTANCE_MODEL_CONFIG. The JSON evidence contains no credential or cookie.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';
import { acceptancePath } from './acceptance-location.mjs';
import { readWebWorkflowModel } from './web-workflow-model.mjs';

const model = await readWebWorkflowModel(acceptancePath('KEECO_ACCEPTANCE_MODEL_CONFIG'));
assert.match(model.modelId, /^glm-5\.3(?:$|-)/i);
const directory = acceptancePath();
const staticRoot = acceptancePath('KEECO_ACCEPTANCE_UI_DIRECTORY');
await mkdir(directory, { recursive: true });
const port = await allocateLoopbackPort();
const origin = 'http://127.0.0.1:' + port;
const root = await mkdtemp(join(directory, 'host-'));
const key = randomBytes(32);
const config = configSchema.parse({
  server: { port },
  identity: { mode: 'local-default', localOrigin: origin, cookieName: 'kee_' + newEntityId() },
  personal: { dataRoot: join(root, 'data') },
  artifacts: { directory: join(root, 'attachments') },
  logging: { level: 'silent' }
});
const start = () =>
  startPersonalLocal(config, {
    staticRoot,
    admissionRuns: true,
    userTerminalHome: root,
    hostKey: {
      id: 'kee-observation',
      current: async () => ({ keyId: 'kee-observation', key }),
      state: async () => 'available',
      historical: async () => null,
      close: async () => {},
      resolveSystemProxy: async () => ({ proxyUrl: model.httpsProxy ?? null })
    }
  });
let host, browser;
try {
  host = await start();
  browser = await chromium.launch();
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 960 }
  });
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
  );
  assert.equal(
    (
      await context.request.post(origin + '/api/v1/auth/local-host', {
        headers: {
          origin,
          'x-keeco-local-bootstrap': '1',
          'x-keeco-local-proof': host.issueLocalBootstrapProof()
        },
        data: {}
      })
    ).status(),
    200
  );
  const post = (path, data) => context.request.post(origin + path, { headers: { origin }, data });
  async function api(path, data) {
    const response =
      data === undefined ? await context.request.get(origin + path) : await post(path, data);
    assert.ok(response.ok(), path + ' HTTP ' + response.status());
    return response.json();
  }
  const { data: provider } = await api('/api/v1/model-providers?scope=own', {
    providerKey: 'kee-observation',
    name: 'GLM',
    baseUrl: model.baseUrl,
    apiKey: model.apiKey
  });
  const { data: catalog } = await api('/api/v1/models?scope=own', {
    providerId: provider.id,
    modelId: 'kee-observation',
    name: model.modelId,
    upstreamModelId: model.modelId,
    protocol: 'openai.chat'
  });
  await api('/api/v1/models/update?scope=own&id=' + catalog.id, {
    contextLength: model.contextLength,
    maxOutputTokens: 4096,
    ...(model.parameterProfile
      ? { protocolCapabilities: { 'openai.chat': { parameterProfile: model.parameterProfile } } }
      : {})
  });
  await api('/api/self/v1/models/default', { defaultModelId: catalog.id });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const identity = await api('/api/v1/kee/identity');
  const me = await api('/api/v1/me');
  assert.equal(identity.kind, 'agent');
  assert.notEqual(identity.id, me.scope.userId);
  const create = async (title) =>
    (await api('/api/v1/sessions', { title, commandKey: newEntityId() })).sessionId;
  const work = await create('正式发布'),
    other = await create('另一项工作');
  const feed = async (sessionId) =>
    (await api('/api/v1/kee/events' + (sessionId ? '?sessionId=' + sessionId : ''))).events;
  const sql = async (statement, params = []) =>
    (await host.runtime.context.sqliteDatabase.query(statement, params)).rows;
  const row = async (inputId) =>
    (await sql('SELECT state,report FROM kee_inbox WHERE event_id=?', [inputId]))[0];
  async function submit(sessionId, text, discussionReference) {
    const detail = await api('/api/v1/sessions/' + sessionId);
    const draft = await api('/api/v1/session-drafts', { sessionId });
    await api('/api/v1/session-inputs', {
      sessionId,
      kind: 'context',
      text,
      submissionToken: draft.submissionToken,
      discussionPolicyRevision: detail.session.policyRevision,
      ...(discussionReference ? { discussionReference } : {})
    });
    const items = (await api('/api/v1/sessions/' + sessionId + '/items')).items;
    const item = items.find((i) => i.kind === 'user_message' && i.payload.text === text);
    assert.ok(item?.itemId?.startsWith('input:'));
    return item.itemId.slice('input:'.length);
  }
  async function waitForState(id, predicate) {
    const end = Date.now() + 105000;
    while (Date.now() < end) {
      const receipt = await row(id);
      const state = receipt?.state;
      if (predicate(state)) return state;
      if (['failed', 'unknown', 'participated', 'quiet'].includes(state)) {
        const usage = await sql(
          "SELECT u.record->>'status' AS status,t.record->>'statusCode' AS http_status,u.record->>'errorCode' AS error_code FROM kee_processing_attempts a LEFT JOIN usage_events u ON u.record->>'logicalRequestId'=a.attempt LEFT JOIN data_model_traces t ON t.request_id=u.record->>'requestId' WHERE a.event_id=?",
          [id]
        );
        throw Error(
          'Unexpected state ' +
            state +
            ' for ' +
            id +
            ' ' +
            JSON.stringify({ usage, detail: state === 'failed' ? receipt.report : null })
        );
      }
      await delay(80);
    }
    throw Error('Timed out waiting for ' + id);
  }
  const original = '凤凰正式版定在周五二十点上线，全程必须对外提供服务。';
  const production = '凤凰正式生产集群的负载均衡器须在周五二十点离线升级，对外服务将中断四十分钟。';
  const rehearsal = '预演用的测试机需要停机四十分钟。这次演练仅用测试机，不涉及正式生产。';
  const guidance = '只关注正式上线，排除测试和预演。';
  const originalId = await submit(work, original);
  await page.goto(origin + '/session/' + work);
  await page.getByRole('button', { name: '记为会话决定', exact: true }).click();
  await page.getByRole('link', { name: '会话决定', exact: true }).click();
  const decision = (await feed(work)).find((e) => e.attention?.mode === 'available');
  assert.equal(decision.evidence[0].inputId, originalId);
  const before = await submit(work, '正式发布的值班安排还在讨论。');
  assert.equal(await row(before), undefined);
  const attention = '/api/v1/kee/events/' + decision.id + '/attention';
  await page.getByRole('button', { name: '留意这项决定' }).click();
  await page.getByLabel('关注条件（可选）').fill(guidance);
  await page.getByRole('button', { name: '开始留意' }).click();
  await page.getByRole('button', { name: '停止留意' }).waitFor();
  const active = async () => (await feed(work)).find((e) => e.id === decision.id)?.attention;
  const generation = (await active()).revision;
  assert.ok(generation);
  await api(attention, { expectedRevision: null, guidance });
  assert.equal((await active()).revision, generation);
  await page.goto(origin + '/kee');
  await page.getByRole('button', { name: '和 Kee 对话' }).click();
  await page.locator('#kee-private-composer textarea[data-agent-composer-input]:focus').waitFor();
  await page.locator('[data-kind="attention"]').filter({ hasText: guidance }).waitFor();

  await host.close();
  host = await start();
  assert.deepEqual(await active(), {
    mode: 'active',
    revision: generation,
    guidance,
    observationMode: 'represent-owner',
    selfAvailable: false,
    inviteFromInputSeq: (
      await sql('SELECT input_seq AS seq FROM session_inputs WHERE id=?', [originalId])
    )[0].seq
  });
  assert.deepEqual(await api('/api/v1/kee/identity'), identity);
  const elsewhere = await submit(other, production);
  assert.equal(await row(elsewhere), undefined);
  assert.deepEqual(await feed(other), []);
  const significant = await submit(work, production);
  const excluded = await submit(work, rehearsal);
  await waitForState(significant, (s) => s === 'participated');
  await waitForState(excluded, (s) => s === 'quiet');
  const entries = await feed(work),
    event = entries.find((e) => e.id === significant);
  assert.equal(event.kind, 'observation');
  assert.equal(event.delivery.mode, 'represent-owner');
  assert.equal(event.delivery.executorId, identity.id);
  assert.equal(event.delivery.representedUserId, me.scope.userId);
  assert.equal(event.delivery.authorityId, generation);
  assert.deepEqual(event.attribution, {
    observerId: identity.id,
    observationMode: 'represent-owner',
    representedUserId: me.scope.userId,
    authority: { kind: 'attention', id: generation },
    judgmentAuthorId: identity.id
  });
  assert.deepEqual(
    event.evidence.map((e) => e.inputId),
    [originalId, significant]
  );
  assert.ok(
    original.includes(event.evidence[0].quote) && production.includes(event.evidence[1].quote)
  );
  assert.ok(!entries.some((e) => e.id === excluded));
  const traces = await sql(
    "SELECT a.event_id,t.record->>'upstreamModel' AS model,u.record->>'status' AS status FROM kee_processing_attempts a JOIN usage_events u ON u.record->>'logicalRequestId'=a.attempt JOIN data_model_traces t ON t.request_id=u.record->>'requestId' WHERE a.event_id IN (?,?)",
    [significant, excluded]
  );
  assert.deepEqual(new Set(traces.map((t) => t.event_id)), new Set([significant, excluded]));
  assert.ok(traces.every((t) => t.model === model.modelId && t.status === 'succeeded'));
  await page.goto(origin + '/kee');
  await page
    .locator('[data-kind="delivery"]')
    .getByRole('link', { name: event.title, exact: true })
    .click();
  const evidence = page.getByRole('region', { name: '这次核对参考的原话' });
  await evidence.getByRole('link', { name: /看这条留言/ }).click();
  assert.equal(new URL(page.url()).searchParams.get('highlightItem'), 'input:' + significant);
  await page
    .getByRole('region', { name: 'Kee 在这段对话里的记录' })
    .screenshot({ path: join(directory, 'evidence.png') });
  await page.getByRole('button', { name: '修改关注条件' }).click();
  await page.getByLabel('关注条件（可选）').fill('只关注正式上线的数据库备份。');
  await page.getByRole('button', { name: '保存条件' }).click();
  await page.getByText('正在留意 · 只关注正式上线的数据库备份。', { exact: true }).waitFor();
  const updated = (await active()).revision;
  assert.notEqual(updated, generation);
  assert.equal(
    (await post(attention, { expectedRevision: generation, guidance: null })).status(),
    409
  );

  // A real observation queued under this revision can no longer publish once stopped.
  const inFlight = await submit(
    work,
    '凤凰正式上线需要的新备份存储已损坏，生产数据库现在无法备份。'
  );
  await waitForState(inFlight, (s) => s === 'reading');
  await api(attention, { expectedRevision: updated, guidance: null });
  await waitForState(inFlight, (s) => s === 'unknown');
  assert.equal((await row(inFlight)).report, null);
  assert.ok(!(await feed(work)).some((e) => e.id === inFlight));
  assert.equal((await post('/api/v1/kee/events/' + inFlight + '/retry', {})).status(), 409);
  const stopped = await submit(work, '正式生产集群将在周五二十点断电。');
  assert.equal(await row(stopped), undefined);
  assert.equal((await active()).mode, 'available');

  // A new decision on an already observed input has a distinct stable receipt.
  const second = await api('/api/v1/highlights', {
    scope: { kind: 'session', sessionId: work },
    type: 'decision',
    source: { kind: 'session_item', sessionId: work, itemId: 'input:' + significant }
  });
  assert.notEqual(second.id, significant);
  assert.equal((await post(attention, { expectedRevision: null, guidance })).status(), 409);
  assert.equal((await post(attention, { expectedRevision: updated, guidance })).status(), 409);
  await api(attention, { expectedRevision: (await active()).revision, guidance: '' });
  const replacement = '/api/v1/kee/events/' + second.id + '/attention';
  const replaceGrant = (await active()).revision;
  await api(replacement, { expectedRevision: replaceGrant, guidance: '留意停机时长。' });
  await page.goto(origin + '/session/' + work + '?panel=kee&keeEvent=' + second.id);
  await page.getByRole('button', { name: '停止留意' }).click();
  await page.getByRole('button', { name: '停止留意' }).waitFor({ state: 'hidden' });
  assert.equal((await active()).mode, 'available');
  const corrected = await submit(work, '凤凰正式版改至周六十点上线，安排了维护公告。', {
    kind: 'correction',
    inputId: originalId
  });
  await waitForState(corrected, (s) => s === 'participated');
  const correctedEvent = (await feed(work)).find((e) => e.id === corrected);
  assert.equal(correctedEvent.kind, undefined);
  assert.deepEqual(
    correctedEvent.evidence.map((e) => e.inputId),
    [originalId, corrected]
  );
  const timeline = (await api('/api/v1/sessions/' + work + '/items')).items;
  assert.equal(timeline.filter((i) => i.kind === 'agent_message').length, 0);
  await api(attention, { expectedRevision: (await active()).revision, guidance });
  const latest = await submit(
    work,
    '凤凰正式版已排定周六十点切断所有生产服务器电源，上线维护无法在该窗口完成。'
  );
  await waitForState(latest, (s) => s === 'participated');
  assert.deepEqual(
    (await feed(work)).find((e) => e.id === latest).evidence.map((e) => e.inputId),
    [corrected, latest]
  );
  const correctedNotice =
    '原停电通知针对另一处机房。凤凰生产服务器周六十点照常供电，该通知不影响这次上线。';
  const noticeId = await submit(work, correctedNotice, { kind: 'correction', inputId: latest });
  const oldWork = (await feed(work)).find((e) => e.id === latest);
  assert.deepEqual(oldWork.corrections, [{ inputId: noticeId, quote: correctedNotice }]);
  assert.equal(oldWork.watch, undefined);
  let reviewId;
  for (let i = 0; i < 180 && !reviewId; i++) {
    reviewId = (
      await sql('SELECT event_id FROM kee_inbox WHERE review_of=? AND review_input=?', [
        latest,
        noticeId
      ])
    )[0]?.event_id;
    if (!reviewId) await delay(100);
  }
  assert.ok(reviewId);
  // A provider can return an unusable JSON object even with structured output enabled.
  // Exercise the ordinary explicit retry and preserve the failed attempt in evidence.
  const firstReviewState = await waitForState(
    reviewId,
    (s) => s === 'failed' || s === 'participated'
  );
  if (firstReviewState === 'failed') {
    const failed = await row(reviewId);
    assert.equal(JSON.parse(failed.report).reason, 'invalid_response');
    await api('/api/v1/kee/events/' + reviewId + '/retry', {});
    await waitForState(reviewId, (s) => s === 'participated');
  }
  const reviewed = (await feed(work)).find((e) => e.id === reviewId);
  assert.equal(reviewed.reviewOf, latest);
  assert.equal(reviewed.reviewOutcome, 'withdrawn');
  assert.deepEqual(
    reviewed.evidence.map((e) => e.inputId),
    [corrected, noticeId]
  );
  assert.ok(correctedNotice.includes(reviewed.evidence[1].quote));
  const method = '只提醒已经由凤凰生产值班员确认的供电变更，其他机房的传闻保持安静。';
  const methodPath = '/api/v1/kee/events/' + reviewId + '/method';
  const methodInput = { guidance: method, expectedRevision: reviewed.methodRevision };
  await api(methodPath, methodInput);
  await api(methodPath, methodInput);
  assert.equal(
    (await post(methodPath, { ...methodInput, guidance: '过时页面的不同做法' })).status(),
    409
  );
  const subsequent = await submit(
    work,
    '凤凰生产值班员已确认，本次上线所在机房周六十点将切断生产电源四十分钟。'
  );
  await waitForState(subsequent, (s) => s === 'participated');
  assert.deepEqual((await feed(work)).find((e) => e.id === subsequent).appliedMethod, {
    guidance: method,
    reviewId
  });
  assert.equal(
    (await sql('SELECT count(*) AS n FROM kee_method_adoptions WHERE review_id=?', [reviewId]))[0]
      .n,
    1
  );
  const home = async () => (await api('/api/v1/kee/home')).events;
  const homeEvents = await home();
  assert.equal(homeEvents.find((e) => e.id === excluded)?.quiet, true);
  assert.equal(homeEvents.find((e) => e.id === reviewId)?.methods[0]?.guidance, method);
  await page.goto(origin + '/kee');
  const main = page.locator('main.kee-home');
  assert.equal(await main.getByText('主体与连续性', { exact: true }).count(), 0);
  await main.getByRole('link', { name: '记住的事', exact: true }).click();
  const steps = main.getByRole('list', { name: '事情经过' });
  await steps.getByRole('button', { name: /你定下的做法/ }).click();
  await steps.getByRole('button', { name: /你定下的做法/, expanded: true }).waitFor();
  assert.ok(
    (await steps.getByRole('button', { name: /你定下的做法/ }).innerText()).includes(method)
  );
  await steps.getByRole('button', { name: /下次遇到时/ }).click();
  await steps.getByRole('button', { name: /下次遇到时/, expanded: true }).waitFor();
  const sourceLink = steps.getByRole('link', { name: '看这段对话' });
  assert.equal(
    new URL(await sourceLink.getAttribute('href'), origin).searchParams.get('keeEvent'),
    subsequent
  );
  await sourceLink.click();
  await page.waitForURL(
    (url) => url.pathname === '/session/' + work && url.searchParams.get('keeEvent') === subsequent
  );
  await page.goBack();
  await steps.getByRole('button', { name: /下次遇到时/, expanded: true }).waitFor();
  await main.getByRole('link', { name: '工作方式', exact: true }).click();
  await main.locator('.kee-panorama img').waitFor();
  const design = main.getByRole('navigation', { name: '设计图目录' });
  for (let i = 1; i <= 5; i++) {
    await design.locator('a[href="/kee?system=' + i + '"]').click();
    await page.waitForURL((url) => url.searchParams.get('system') === String(i));
    await main
      .locator('.kee-module-id')
      .filter({ hasText: i + '.1' })
      .first()
      .waitFor();
    assert.equal(await main.locator('.kee-system-view section').count(), 4);
    assert.equal(await main.locator('.kee-duty').count(), 12);
  }
  assert.equal((await fetch(origin + '/api/v1/kee/home')).status, 401);
  await api('/api/v1/highlights/' + decision.id + '/dismiss', {});
  assert.ok(!(await feed()).some((e) => [decision.id, significant, corrected].includes(e.id)));
  assert.ok(!(await home()).some((e) => [decision.id, reviewId, subsequent].includes(e.id)));
  await api('/api/v1/highlights/' + decision.id + '/restore', {});
  assert.equal((await active()).mode, 'available');
  // Use the ordinary membership invitation, then revoke just this specific Kee.
  const memberDecisionInput = await submit(other, '周一九点开会时，所有同事都从大楼北门入场。');
  const memberDecision = await api('/api/v1/highlights', {
    type: 'decision',
    scope: { kind: 'session', sessionId: other },
    source: { kind: 'session_item', sessionId: other, itemId: 'input:' + memberDecisionInput }
  });
  const configPath = '/api/v1/kee/events/' + memberDecision.id + '/attention';
  const ownFocus = async () =>
    (await feed(other)).find((e) => e.id === memberDecision.id).attention;
  const ownInput = {
    guidance: '只关注北门临时封闭。',
    observationMode: 'self',
    expectedRevision: null
  };
  assert.equal((await post(configPath, ownInput)).status(), 409);
  await page.goto(origin + '/session/' + other + '?panel=kee&keeEvent=' + memberDecision.id);
  await page.getByRole('button', { name: '留意这项决定' }).click();
  await page.getByRole('button', { name: '邀请 Kee 作为查看者，从这项决定起阅读会话' }).click();
  await page.getByText('Kee 自己的成员身份', { exact: true }).waitFor();
  await page.getByLabel('关注条件（可选）').fill(ownInput.guidance);
  await page.getByRole('button', { name: '开始留意' }).click();
  await page.getByText('观察身份：Kee 自己', { exact: true }).waitFor();
  assert.equal((await ownFocus()).observationMode, 'self');
  const selfInput = await submit(
    other,
    '大楼物业正式通知，本周一上午九点北门封闭维修，开会人员无法从北门进入。'
  );
  await waitForState(selfInput, (s) => s === 'participated');
  const ownWork = (await feed(other)).find((e) => e.id === selfInput);
  const ownReceipt = ownWork.attribution;
  assert.equal(ownWork.delivery.mode, 'self');
  assert.equal(ownWork.delivery.executorId, identity.id);
  assert.equal(ownWork.delivery.representedUserId, null);
  assert.equal(ownWork.delivery.authorityId, ownReceipt.authority.id);
  assert.equal(ownReceipt.observationMode, 'self');
  assert.equal(ownReceipt.authority.kind, 'membership');
  assert.equal(ownReceipt.observerId, identity.id);
  assert.equal(ownReceipt.judgmentAuthorId, identity.id);
  assert.ok(!('representedUserId' in ownReceipt));
  assert.ok(
    (
      await context.request.delete(
        origin + '/api/v1/sessions/' + other + '/members/agent/' + identity.id,
        { headers: { origin } }
      )
    ).ok()
  );
  const noRead = await submit(other, '物业已通知北门在周一会议期间继续封闭。');
  await waitForState(noRead, (s) => s === 'unknown');
  assert.equal(
    (
      await sql(
        "SELECT 1 FROM kee_processing_attempts a JOIN usage_events u ON u.record->>'logicalRequestId'=a.attempt WHERE a.event_id=?",
        [noRead]
      )
    ).length,
    0
  );
  assert.equal(
    (
      await post(configPath, { ...ownInput, expectedRevision: (await ownFocus()).revision })
    ).status(),
    409
  );
  assert.equal((await fetch(origin + '/api/v1/kee/events')).status, 401);
  await writeFile(
    join(directory, 'result.json'),
    JSON.stringify(
      {
        model: model.modelId,
        reviewFormatRetry: firstReviewState === 'failed',
        verifiedAt: new Date().toISOString(),
        event,
        traces,
        passed: [
          'explicit opt-in',
          'session scope',
          'restart persistence',
          'quoted conflict',
          'quiet rehearsal',
          'evidence links',
          'stale edit rejection',
          'withdrawal during processing',
          'no work after stop',
          'stale form after stop',
          'corrected decision as new baseline',
          'mark observed note',
          'replace focus',
          'explicit correction',
          'dismiss and restore',
          'private timeline',
          'home links five systems and sixty responsibilities to evidence',
          'adopted method and later outcome retain their source after navigation',
          'withdrawn source disappears from home',
          'stable Kee identity across restart',
          'invited Kee member observes as self',
          'revocation prevents self inference and fallback',
          'separate observation authority and judgment authorship',
          'retire superseded advice',
          'reassess against both signed sources',
          'owner-adopted method used in a later participation'
        ]
      },
      null,
      2
    ),
    { mode: 0o600 }
  );
  console.log('Verified personal observation, current authority and real model evidence.');
} finally {
  try {
    await browser?.close();
  } finally {
    try {
      await host?.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
}
