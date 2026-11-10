/* global MouseEvent, document, localStorage */
// Run only against ui-system-browser.mjs and the disposable OAuth preview.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
const info = JSON.parse(await readFile(process.env.COMMUNITY_PREVIEW_INFO, 'utf8'));
for (const key of ['adminOrigin', 'communityOrigin']) {
  const url = new URL(info[key]);
  assert.equal(url.hostname, '127.0.0.1');
  assert.ok(!['5188', '5175', '8081'].includes(url.port));
}
assert.equal(info.password, 'Isolated-test-password-2026');
const evidence = resolve(process.env.GOVERNANCE_EVIDENCE || '.local/governance-experience');
await mkdir(evidence, { recursive: true });
const report = { passed: false, checks: [], pageErrors: [] };
const browser = await chromium.launch({ headless: true });
let latest;
const check = (name) => {
  report.checks.push(name);
  console.log('PASS:', name);
};
const snap = async (p, name) => {
  await p.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {}))
    );
  });
  return p.screenshot({
    path: resolve(evidence, name + '.png'),
    fullPage: true,
    animations: 'disabled'
  });
};
async function page() {
  const p = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  p.setDefaultTimeout(20000);
  latest = p;
  p.on('pageerror', (e) => report.pageErrors.push(e.message));
  return p;
}
async function login(p, user) {
  await p.goto(info.adminOrigin + '/admin/login');
  await p.getByPlaceholder('请输入用户名或邮箱').fill(user);
  await p.getByPlaceholder('请输入密码').fill(info.password);
  await p.getByRole('checkbox').check();
  await p.getByRole('button', { name: /^登\s*录$/ }).click();
  await p.waitForURL((u) => ['/admin/home', '/admin/publish/mine'].includes(u.pathname));
}
async function api(p, path, body, status = 200) {
  const result = await p.evaluate(
    async ({ path, body }) => {
      const token = JSON.parse(localStorage.getItem('linkee.admin.session.v1')).access_token;
      const response = await fetch('/api' + path, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      return { status: response.status, data: await response.json() };
    },
    { path, body }
  );
  assert.equal(result.status, status, JSON.stringify(result.data));
  return result.data;
}
async function fail(p, pattern) {
  await p.route(pattern, (r) =>
    r.request().method() === 'POST'
      ? r.fulfill({ status: 503, json: { error: '隔离验收：暂时无法提交' } })
      : r.continue()
  );
}
async function countWrites(p, pattern, run) {
  await p.unroute(pattern);
  let count = 0;
  await p.route(pattern, async (r) => {
    if (r.request().method() === 'POST') {
      count++;
      await new Promise((done) => setTimeout(done, 250));
    }
    await r.continue();
  });
  const response = p.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().includes(pattern.replace('**', ''))
  );
  await run();
  const result = await response;
  assert.ok(result.ok(), await result.text());
  await p.unroute(pattern);
  assert.equal(count, 1);
  return count;
}
async function double(button) {
  await button.evaluate((el) => {
    el.click();
    el.click();
  });
}
const error = (p) => p.getByRole('alert').filter({ hasText: '隔离验收：暂时无法提交' });
try {
  if (process.argv.includes('--devices-only') || process.argv.includes('--all')) {
    const fixture = JSON.parse(
      await readFile('.local/control-audit/browser-environment.json', 'utf8')
    );
    assert.match(fixture.schema, /^ui_system_[a-f0-9]+$/);
    assert.equal(new URL(fixture.personal).origin, 'http://127.0.0.1:4347');
    report.schema = fixture.schema;
    const primary = await page();
    await primary.goto(fixture.personal);
    await primary.goto('http://127.0.0.1:4347/profile/devices');
    await primary.getByRole('button', { name: '先看看工作台', exact: true }).click();
    assert.equal(
      (await primary.request.get('http://127.0.0.1:4347/api/v1/ui-plugins')).status(),
      200
    );
    assert.equal((await fetch('http://127.0.0.1:4347/api/v1/ui-plugins')).status, 401);
    const other = await page();
    await other.goto(fixture.personal);
    const response = await other.request.get('http://127.0.0.1:4347/api/v1/account/devices');
    assert.equal(response.status(), 200);
    const target = (await response.json()).data.find((d) => d.current);
    assert.ok(target);
    latest = primary;
    await primary.getByRole('button', { name: '刷新', exact: true }).click();
    const row = primary.locator('article.device-row').filter({ hasText: target.id });
    await row.getByRole('button', { name: '禁止访问', exact: true }).click();
    await primary.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
    assert.equal(
      (await other.request.get('http://127.0.0.1:4347/api/v1/account/devices')).status(),
      200
    );
    const pattern = '**/api/v1/account/devices/' + target.id;
    await primary.route(pattern, (r) =>
      r.fulfill({ status: 503, json: { error: { message: '隔离设备操作失败' } } })
    );
    await row.getByRole('button', { name: '禁止访问', exact: true }).click();
    await primary
      .getByRole('dialog')
      .getByRole('button', { name: '禁止访问', exact: true })
      .click();
    await primary.getByRole('dialog').getByText('隔离设备操作失败', { exact: true }).waitFor();
    await snap(primary, 'device-failure');
    assert.equal(
      (await other.request.get('http://127.0.0.1:4347/api/v1/account/devices')).status(),
      200
    );
    await countWrites(primary, pattern, async () => {
      await double(
        primary.getByRole('dialog').getByRole('button', { name: '禁止访问', exact: true })
      );
      await primary.getByRole('dialog').waitFor({ state: 'hidden' });
    });
    assert.equal(
      (await other.request.get('http://127.0.0.1:4347/api/v1/account/devices')).status(),
      401
    );
    await primary.getByRole('tab', { name: /已禁止/ }).click();
    await row.getByRole('button', { name: '恢复访问' }).waitFor();
    await primary.setViewportSize({ width: 390, height: 844 });
    await snap(primary, 'device-blocked-mobile');
    await row.getByRole('button', { name: '恢复访问' }).focus();
    await primary.keyboard.press('Enter');
    await primary.getByRole('dialog').getByRole('button', { name: '恢复访问' }).click();
    await primary.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.equal(
      (await other.request.get('http://127.0.0.1:4347/api/v1/account/devices')).status(),
      401
    );
    await primary.reload();
    assert.equal(new URL(primary.url()).searchParams.get('deviceStatus'), 'blocked');
    await primary.getByRole('tab', { name: /已禁止/ }).waitFor();
    assert.equal(
      await primary.getByRole('tab', { name: /已禁止/ }).getAttribute('aria-selected'),
      'true'
    );
    const devices = (
      await (await primary.request.get('http://127.0.0.1:4347/api/v1/account/devices')).json()
    ).data;
    assert.equal(devices.find((d) => d.id === target.id).blocked, false);
    check('登录设备：取消/失败不撤销会话；防重禁止后真实401；恢复保留且不复活旧会话；窄屏键盘操作');
  }
  if (!process.argv.includes('--devices-only')) {
    const owner = await page();
    await login(owner, 'owner');
    const team = await api(owner, '/team/account');
    const outsider = await page();
    await login(outsider, 'outsider');
    await outsider.goto(info.adminOrigin + '/admin/publish/team/members');
    await outsider.getByRole('combobox', { name: '已认证企业' }).click();
    await outsider.getByTitle(team.name, { exact: true }).click();
    await fail(outsider, '**/api/team/join');
    await outsider.getByRole('button', { name: '提交加入申请' }).click();
    await error(outsider).waitFor();
    await outsider.getByTitle(team.name, { exact: true }).first().waitFor();
    await countWrites(outsider, '**/api/team/join', async () => {
      await double(outsider.getByRole('button', { name: '提交加入申请' }));
      await outsider.getByRole('cell', { name: '待审核', exact: true }).waitFor();
    });
    check('企业加入：失败保留选择，重试一次写入，显示真实待审核状态');
    latest = owner;
    await owner.goto(info.adminOrigin + '/admin/publish/team/members');
    const memberRow = owner
      .getByRole('row')
      .filter({ has: owner.getByRole('cell', { name: 'outsider', exact: true }) });
    await memberRow.getByRole('button', { name: '允许加入' }).waitFor();
    await fail(owner, '**/api/team/members');
    await memberRow.getByRole('button', { name: '允许加入' }).click();
    await error(owner).waitFor();
    await countWrites(owner, '**/api/team/members', async () => {
      await double(memberRow.getByRole('button', { name: '允许加入' }));
      await memberRow.getByRole('cell', { name: '已加入', exact: true }).waitFor();
    });
    await memberRow.getByRole('button', { name: '授权发布', exact: true }).click();
    await memberRow.getByRole('button', { name: '撤销发布权限' }).waitFor();
    await owner.reload();
    await memberRow.getByRole('button', { name: '撤销发布权限' }).click();
    await memberRow.getByRole('button', { name: '授权发布', exact: true }).waitFor();
    assert.equal(
      (await api(owner, '/team/members')).find((m) => m.username === 'outsider').canPublish,
      false
    );
    check('企业成员：审核失败恢复、防重；发布权限真实授予、重载保留和撤销');
    await memberRow.getByRole('button', { name: '移除成员' }).click();
    await owner
      .getByRole('dialog')
      .getByRole('button', { name: /取\s*消/ })
      .click();
    await memberRow.getByRole('cell', { name: '已加入', exact: true }).waitFor();
    await memberRow.getByRole('button', { name: '移除成员' }).click();
    await fail(owner, '**/api/team/members');
    await owner.getByRole('dialog').getByRole('button', { name: '移除成员' }).click();
    await error(owner).waitFor();
    await owner.setViewportSize({ width: 390, height: 844 });
    await snap(owner, 'member-remove-mobile');
    await countWrites(owner, '**/api/team/members', async () => {
      await double(owner.getByRole('dialog').getByRole('button', { name: '移除成员' }));
      await memberRow.getByRole('cell', { name: '已移除', exact: true }).waitFor();
    });
    await owner.setViewportSize({ width: 1440, height: 960 });
    check('移除成员：取消不改变权限，确认后显示真实移除结果');
    await owner.goto(info.adminOrigin + '/admin/publish/team/services');
    await owner.getByLabel('用途说明').fill('隔离验收企业使用服务的完整申请说明');
    await owner.getByRole('checkbox').first().check();
    await fail(owner, '**/api/team/access-requests');
    await owner.getByRole('button', { name: '提交社区审核' }).click();
    await error(owner).waitFor();
    assert.equal(
      await owner.getByLabel('用途说明').inputValue(),
      '隔离验收企业使用服务的完整申请说明'
    );
    assert.ok(await owner.getByRole('checkbox').first().isChecked());
    await countWrites(owner, '**/api/team/access-requests', async () => {
      await double(owner.getByRole('button', { name: '提交社区审核' }));
      await owner.getByLabel('用途说明').evaluate(
        (el) =>
          new Promise((resolve) => {
            const poll = () => (el.value === '' ? resolve() : setTimeout(poll, 20));
            poll();
          })
      );
    });
    const pending = (await api(owner, '/team/access-requests')).find(
      (r) => r.status === 'pending' && r.channel === 'api'
    );
    assert.ok(pending);
    check('企业服务申请：失败保留用途与清单、重试防重、成功清空输入');
    const admin = await page();
    await login(admin, 'admin');
    await admin.goto(
      info.adminOrigin +
        `/admin/system/access-requests?id=${pending.id}&decision=approved&page=1&size=20`
    );
    await admin.getByLabel('审核说明').fill('核验用途后仅批准申请清单中的权限');
    await admin.getByRole('checkbox').first().check();
    await fail(admin, '**/api/admin/access-requests');
    await admin.getByRole('button', { name: '确认审核' }).click();
    await error(admin).waitFor();
    assert.equal(
      await admin.getByLabel('审核说明').inputValue(),
      '核验用途后仅批准申请清单中的权限'
    );
    assert.ok(await admin.getByRole('checkbox').first().isChecked());
    await snap(admin, 'access-failure');
    await admin.setViewportSize({ width: 390, height: 844 });
    await snap(admin, 'access-mobile');
    await admin.setViewportSize({ width: 1440, height: 960 });
    await countWrites(admin, '**/api/admin/access-requests', async () => {
      await double(admin.getByRole('button', { name: '确认审核' }));
      await admin.waitForURL((u) => !u.searchParams.get('id'));
    });
    assert.equal(new URL(admin.url()).searchParams.get('size'), '20');
    const approved = (await api(admin, '/admin/access-requests')).find((r) => r.id === pending.id);
    assert.equal(approved.status, 'approved');
    assert.deepEqual(approved.approvedScopes, pending.requestedScopes);
    check('授权审批：503 后保留意见与授权范围，一次真实审批，返回保留分页');
    const existingReject = (await api(owner, '/team/access-requests')).find(
      (r) => r.channel === 'mcp' && r.status === 'pending'
    );
    const rejectedRequest =
      existingReject ||
      (await api(owner, '/team/access-requests', {
        channel: 'mcp',
        scopes: ['get_briefing_contract'],
        reason: '隔离验收拒绝流程保留审核说明'
      }));
    const rejectedID =
      rejectedRequest.id ||
      (await api(owner, '/team/access-requests')).find(
        (r) => r.channel === 'mcp' && r.status === 'pending'
      ).id;
    await admin.goto(
      info.adminOrigin + `/admin/system/access-requests?id=${rejectedID}&decision=rejected`
    );
    await admin.getByLabel('审核说明').fill('用途需要补充，暂不批准');
    // The rejection modal leaves the table mounted; its reload must not erase the review.
    await Promise.all([
      admin.waitForResponse(
        (r) => r.url().endsWith('/api/admin/access-requests') && r.request().method() === 'GET'
      ),
      admin
        .locator('[aria-label="reload"]')
        .evaluate((el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    ]);
    assert.equal(await admin.getByLabel('审核说明').inputValue(), '用途需要补充，暂不批准');
    await admin.getByRole('dialog').getByRole('button', { name: '确认审核' }).click();
    await admin.waitForURL((u) => !u.searchParams.get('id'));
    assert.equal(
      (await api(admin, '/admin/access-requests')).find((r) => r.id === rejectedID).status,
      'rejected'
    );
    check('拒绝审批：后台列表刷新不清空审核草稿，真实拒绝后返回');
    // A real skill submission remains private until an operator approves this revision.
    const key = 'governance-skill-' + Date.now().toString(36);
    const skill = await api(
      owner,
      '/skills/publish',
      {
        key,
        name: '隔离内容审核',
        summary: '隔离环境审核发布验收',
        description: '这是供隔离审核流程读取的测试正文。',
        source: 'generated',
        version: '1.0.0'
      },
      201
    );
    await admin.goto(
      info.adminOrigin + `/admin/hub/capabilities?resource=capabilities&id=${skill.id}`
    );
    await admin.getByRole('tab', { name: '内容审核', exact: true }).click();
    await admin.getByLabel('审核意见').fill('已核验提交正文和使用范围');
    await fail(admin, '**/api/admin/skills/review');
    await admin.getByRole('button', { name: '确认审核' }).click();
    await error(admin).waitFor();
    assert.equal(await admin.getByLabel('审核意见').inputValue(), '已核验提交正文和使用范围');
    const before = await fetch(
      info.endpoints.community + '/api/capabilities/detail?id=' + skill.id
    );
    assert.equal(before.status, 404);
    await countWrites(admin, '**/api/admin/skills/review', async () => {
      await double(admin.getByRole('button', { name: '确认审核' }));
      await admin.waitForURL((u) => !u.searchParams.get('id'));
    });
    const published = await fetch(
      info.endpoints.community + '/api/capabilities/detail?id=' + skill.id
    );
    assert.equal(published.status, 200);
    assert.equal((await published.json()).reviewStatus, 'approved');
    check('Skill 审核：失败保留意见与私有状态，防重重试后公开可读');
    await admin.goto(
      info.adminOrigin + '/admin/content/articles?collection=articles&new=1&q=隔离&state=drafts'
    );
    await admin.getByLabel('标题', { exact: true }).fill('隔离发布体验验收');
    await admin
      .getByLabel('列表摘要', { exact: true })
      .fill('用于验证保存草稿与正式发布的真实状态。');
    const body = '## 实际内容\n\n保存草稿不会公开。正式发布后访客可读。';
    await admin.getByLabel('文档正文').fill(body);
    await fail(admin, '**/api/admin/content/save');
    await admin.getByRole('button', { name: '保存草稿' }).click();
    await error(admin).waitFor();
    assert.equal(await admin.getByLabel('文档正文').inputValue(), body);
    await countWrites(admin, '**/api/admin/content/save', async () => {
      await double(admin.getByRole('button', { name: '保存草稿' }));
      await admin.waitForURL((u) => u.searchParams.has('id'));
      await admin.getByText('草稿 v1 / 公开 v0').waitFor();
    });
    const contentID = new URL(admin.url()).searchParams.get('id');
    const record = await api(admin, '/admin/content/record?id=' + contentID);
    assert.equal(record.published, false);
    await admin.reload();
    assert.equal(await admin.getByLabel('文档正文').inputValue(), body);
    await admin.getByRole('button', { name: '发布到网站' }).click();
    await admin
      .getByRole('dialog')
      .getByRole('button', { name: /取\s*消/ })
      .click();
    assert.equal((await api(admin, '/admin/content/record?id=' + contentID)).published, false);
    await fail(admin, '**/api/admin/content/save');
    await admin.getByRole('button', { name: '发布到网站' }).click();
    await admin.getByRole('dialog').getByRole('button', { name: '确认发布' }).click();
    await error(admin).waitFor();
    await countWrites(admin, '**/api/admin/content/save', async () => {
      await double(admin.getByRole('dialog').getByRole('button', { name: '确认发布' }));
      await admin.getByText('内容已发布，公开页面已更新。').waitFor();
    });
    const final = await api(admin, '/admin/content/record?id=' + contentID);
    assert.equal(final.published, true);
    const publicPage = await page();
    await publicPage.goto(info.communityOrigin + '/planet/' + final.key);
    await publicPage.getByText('保存草稿不会公开。正式发布后访客可读。', { exact: true }).waitFor();
    await publicPage.setViewportSize({ width: 390, height: 844 });
    await snap(publicPage, 'published-mobile');
    latest = admin;
    await admin.setViewportSize({ width: 390, height: 844 });
    await snap(admin, 'content-mobile');
    await admin.getByRole('button', { name: /返回列表/ }).focus();
    await admin.keyboard.press('Enter');
    await admin.waitForURL((u) => !u.searchParams.get('id'));
    assert.equal(new URL(admin.url()).searchParams.get('q'), '隔离');
    check('文章发布：草稿失败保留、防重、刷新恢复；发布取消/失败/重试、公开页正文与窄屏键盘返回');
  }
  report.passed = report.pageErrors.length === 0;
  assert.ok(report.passed, report.pageErrors.join('\n'));
} catch (e) {
  report.error = String(e.stack || e);
  if (latest) {
    await snap(latest, 'failure').catch(() => {});
    await writeFile(
      resolve(evidence, 'failure-body.txt'),
      await latest
        .locator('body')
        .innerText()
        .catch(() => '')
    );
  }
  throw e;
} finally {
  await writeFile(resolve(evidence, 'report.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
