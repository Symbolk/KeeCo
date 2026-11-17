import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// The caller supplies a disposable, seeded local Plane and a fresh browser context.
export async function preparePlanePage(page, stateFile) {
  const { email, password, ports, workspaceSlug } = JSON.parse(await readFile(stateFile, 'utf8'));
  const origin = 'http://127.0.0.1:' + ports.proxy;
  const request = page.context().request;
  const csrf = await (await request.get(origin + '/auth/get-csrf-token/')).json();
  const login = await request.post(origin + '/auth/sign-in/', {
    form: { email, password, csrfmiddlewaretoken: csrf.csrf_token },
    headers: { Origin: origin, Referer: origin + '/' },
    maxRedirects: 0
  });
  assert.equal(login.status(), 302);
  await page.goto(origin + '/' + workspaceSlug + '/projects/', { waitUntil: 'domcontentloaded' });
  await page
    .getByRole('button', { name: /^Add project$/i })
    .first()
    .click({ timeout: 120000 });
  await page.locator('[role=dialog] [name=identifier]').waitFor();
  return { targetUrl: page.url(), workspaceSlug, origin };
}

// Drive only the decision protocol. The unmodified upstream Runtime, adapter, application,
// database, GUI form submissions, handback checks and MCP refusals are all exercised live.
export async function exercisePlaneHandoff({
  withAgentPage,
  stateFile,
  runtimeRoot,
  evidence,
  takeover,
  beforeReturn,
  humanSave
}) {
  const load = (file) => import(pathToFileURL(join(runtimeRoot, 'demo/runtime', file)).href);
  const { startRuntime } = await load('server.mjs');
  const { withMcp } = await load('mcp.mjs');
  const identifier = 'K' + randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const fields = {
    project: {
      name: 'Handoff ' + identifier,
      identifier,
      description: 'Verify a native project form.'
    },
    issue: { name: 'Review ' + identifier, description: 'Review the project with the customer.' },
    cycle: { description: 'The customer will supply the formal name.' }
  };
  const humanName = 'Customer ' + identifier;
  const query =
    Object.values(fields).flatMap(Object.values).join(' ') + ' I will save the cycle myself.';
  const agent = {
    provider: 'local-protocol-test',
    model: 'scripted-decisions',
    async decide(context) {
      const { current } = context;
      let tool, input;
      if (!current.prepared) {
        tool = current.stage + '.prepare';
        input = { fields: fields[current.stage], sources: fields[current.stage] };
      } else if (current.stage === 'cycle') {
        tool = 'request_user';
        input = { question: 'Please confirm the cycle name and save the open form.' };
      } else {
        tool = current.stage + '.submit';
        input = current.fields;
      }
      return {
        decision: {
          run_id: context.run_id,
          resume_revision: context.resume_revision,
          context_revision: context.context_revision,
          tool,
          arguments_json: JSON.stringify(input)
        },
        evidence: { provider: this.provider, model: this.model }
      };
    }
  };
  await mkdir(evidence, { recursive: true });
  let service, namePath, project, issue, projectOrigin, response201;
  const bind = async (page) => {
    const { targetUrl, workspaceSlug, origin } = await preparePlanePage(page, stateFile);
    projectOrigin = origin;
    namePath = '/api/workspaces/' + workspaceSlug + '/projects/';
    service = await startRuntime({
      targetUrl,
      browser: {
        contexts: () => [{ pages: () => [page] }],
        version: () => page.context().browser().version()
      },
      port: 0,
      evidenceDir: join(evidence, 'runtime'),
      adapter: 'plane_handoff',
      externalHost: true,
      agent
    });
    assert.equal(service.page, page);
  };
  const api = async (path, body) => {
    const response = await globalThis.fetch(
      service.origin + '/api/' + path,
      body === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-demo-host': '1' },
            body: JSON.stringify(body)
          }
    );
    const result = await response.json();
    assert.equal(response.ok, true, JSON.stringify(result));
    return result;
  };
  const rows = async (page) => {
    const response = await page
      .context()
      .request.get(projectOrigin + namePath + project.id + '/cycles/');
    assert.equal(response.ok(), true);
    const result = await response.json();
    return Array.isArray(result) ? result : result.results;
  };
  try {
    await withAgentPage(async (page) => {
      await bind(page);
      await api('start', { query });
      const state = await api('state');
      assert.equal(state.state, 'WAITING_USER', JSON.stringify(state.workflow?.steps));
      project = state.workflow.records.project;
      issue = state.workflow.records.issue;
      assert.equal(issue.parent_id, project.id);
      const title = page.locator('[role=dialog] [name=name]');
      assert.equal(await title.inputValue(), '');
      assert.equal((await rows(page)).length, 0);
      await page.screenshot({ path: join(evidence, 'waiting-user.png') });
      // Observe the application's native write independently of the controller that issues it.
      response201 = page
        .waitForResponse(
          (r) =>
            r.url() === projectOrigin + namePath + project.id + '/cycles/' &&
            r.request().method() === 'POST',
          { timeout: 60000 }
        )
        .then(
          (r) => r.status(),
          () => null
        );
    });
    await takeover();
    await api('takeover', {});
    let state = await api('state');
    assert.equal(state.state, 'HUMAN_ACTIVE');
    const refused = await withMcp(service.origin, (client) =>
      client.callTool({
        name: 'cycle.prepare',
        arguments: {
          surface_instance_id: state.active_surface_id,
          owner_epoch: state.owner_epoch,
          input: { name: 'Blocked concurrent write' }
        }
      })
    );
    assert.equal(refused.isError, true);
    assert.match(JSON.stringify(refused.content), /WRITE_BLOCKED/);
    await humanSave(humanName);
    assert.equal(await response201, 201);
    await beforeReturn();
    return await withAgentPage(async (page) => {
      assert.equal(service.page, page);
      await page.getByText(humanName, { exact: true }).first().waitFor();
      state = await api('state');
      const handback = {
        handoff_id: state.handoff.id,
        expected_state_version: state.state_version
      };
      await api('return', handback);
      state = await api('state');
      assert.equal(state.state, 'COMPLETED');
      assert.equal(
        state.workflow.steps.find((step) => step.id === 'cycle').status,
        'completed_by_user'
      );
      await api('return', handback);
      const cycles = await rows(page);
      assert.equal(cycles.length, 1);
      assert.equal(cycles[0].name, humanName);
      assert.equal(cycles[0].project_id, project.id);
      assert.equal(cycles[0].id, state.workflow.records.cycle.id);
      const summary = {
        identifier,
        projectId: project.id,
        issueId: issue.id,
        cycleId: cycles[0].id,
        state: state.state,
        steps: state.workflow.steps,
        concurrentWrite: 'WRITE_BLOCKED',
        cycleCountAfterRepeatedReturn: cycles.length,
        humanDriver: 'scripted',
        decisionDriver: agent.model
      };
      await writeFile(join(evidence, 'result.json'), JSON.stringify(summary, null, 2));
      await page.screenshot({ path: join(evidence, 'completed.png') });
      return summary;
    });
  } finally {
    await service?.close();
  }
}
