import { writeFileSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

// Real provider, real source HTTP, real product API. No generated model responses,
// shared-database writes, or direct insertion of demo entities.
export async function runResearchScenarios({
  request,
  submit,
  pool,
  app,
  cookie,
  _catalogId,
  model,
  modelRequests,
  browser,
  resume = false
}) {
  const file = '.local/agent-research-acceptance.json';
  const report = resume
    ? JSON.parse(readFileSync(file, 'utf8'))
    : {
        model,
        isolated: true,
        passed: false,
        phases: [],
        sources: [
          'https://www.anthropic.com/engineering/building-effective-agents',
          'https://www.anthropic.com/engineering/advanced-tool-use',
          'https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents',
          'https://huggingface.co/blog/smolagents',
          'https://arxiv.org/html/2210.03629v3'
        ]
      };
  const persist = () => {
    writeFileSync(file, JSON.stringify(report, null, 2));
    writeFileSync('.local/agent-research-requests.json', JSON.stringify(modelRequests));
  };
  const approvals = new Set(['research.fetch', 'report.html', 'memory.write', 'automation.create']);
  async function settle(sessionId, creation = false) {
    for (let attempt = 0; attempt < 1800; attempt++) {
      await sleep(500);
      const pending = (
        await pool.query(
          "SELECT c.id,c.run_id,c.capability_id,c.approval FROM agent_calls c JOIN agent_runs r ON r.id=c.run_id WHERE r.session_id=$1 AND c.approval->>'status'='pending'",
          [sessionId]
        )
      ).rows;
      for (const call of pending) {
        if (!approvals.has(call.capability_id))
          throw Error('Unexpected approval: ' + call.capability_id);
        await request('POST', `/api/v1/runs/${call.run_id}/approvals/${call.id}`, {
          requestDigest: call.approval.requestDigest,
          decision: 'approved'
        });
      }
      const view = await request('GET', `/api/v1/sessions/${sessionId}`);
      if (
        view.liveRun ||
        !view.inputs.length ||
        view.inputs.some((i) =>
          ['accepted', 'queued', 'attached', 'runtime_received', 'applied'].includes(i.status)
        )
      )
        continue;
      const runs = (
        await pool.query(
          'SELECT id,status,output,failure,binding FROM agent_runs WHERE session_id=$1 ORDER BY created_at DESC',
          [sessionId]
        )
      ).rows;
      const latest = runs[0];
      if (latest?.status !== 'succeeded')
        throw Error('Run did not succeed: ' + JSON.stringify(latest));
      const jobs = (await request('GET', `/api/v1/sessions/${sessionId}/creations`)).creations;
      const job = jobs.at(-1);
      if (creation && job?.state === 'published') return { run: latest, job };
      if (creation && job?.state !== 'awaiting_confirmation')
        throw Error('No publication review: ' + JSON.stringify({ job, output: latest.output }));
      if (creation) {
        const decided = await request(
          'POST',
          `/api/v1/sessions/${sessionId}/creations/${job.id}/decision`,
          {
            confirmationId: job.confirmation.id,
            digest: job.confirmation.digest,
            decision: 'publish'
          }
        );
        if (decided.creation.state !== 'published') throw Error('Publication failed');
        await settle(sessionId);
        return { run: latest, job: decided.creation };
      }
      return { run: latest, job };
    }
    throw Error('Research session timed out: ' + sessionId);
  }
  let authoringSession = report.authoringSession,
    agentId = report.agentId;
  async function round(name, text, { authoring = false, creation = false, fresh = false } = {}) {
    const prior = report.phases.find((phase) => phase.name === name);
    if (prior) return prior;
    const start = modelRequests.length;
    console.log(JSON.stringify({ phase: name, state: 'running' }));
    if (report.inProgress?.name === name) {
      const previous = (
        await pool.query(
          'SELECT id,status FROM agent_runs WHERE session_id=$1 ORDER BY created_at DESC LIMIT 1',
          [report.inProgress.sessionId]
        )
      ).rows[0];
      if (previous && ['failed', 'canceled', 'cancelled'].includes(previous.status)) {
        report.failedAttempts ??= [];
        report.failedAttempts.push({ name, runId: previous.id, status: previous.status });
        const view = await request('GET', `/api/v1/sessions/${report.inProgress.sessionId}`);
        if (view.session.dispatchPaused)
          await request('POST', `/api/v1/sessions/${report.inProgress.sessionId}/controls`, {
            action: 'continue',
            expectedControlRevision: view.session.controlRevision,
            controlToken: `research-resume-${view.session.controlRevision}`
          });
        await submit(
          '继续刚才未完成的操作。先读取已有创建任务和版本，复用已保存的草稿与有效测试结果，准备发布确认，不要另建资源。',
          { sessionId: report.inProgress.sessionId }
        );
        persist();
      }
    }
    const submitted =
      report.inProgress?.name === name
        ? { sessionId: report.inProgress.sessionId }
        : await submit(
            text,
            authoring
              ? authoringSession
                ? { sessionId: authoringSession }
                : { projectId: report.projectId }
              : {
                  agentId,
                  projectId: report.projectId,
                  ...(!fresh && report.researchSession ? { sessionId: report.researchSession } : {})
                }
          );
    if (authoring) authoringSession = submitted.sessionId;
    else report.researchSession = submitted.sessionId;
    report.authoringSession = authoringSession;
    report.inProgress = { name, sessionId: submitted.sessionId, text };
    persist();
    const done = await settle(submitted.sessionId, creation);
    const calls = (
      await pool.query(
        'SELECT capability_id,status,input,result,error FROM agent_calls WHERE run_id=$1 ORDER BY created_at',
        [done.run.id]
      )
    ).rows;
    const phase = {
      name,
      text,
      sessionId: submitted.sessionId,
      runId: done.run.id,
      output: done.run.output,
      job: creation ? done.job : undefined,
      calls,
      requestStart: start,
      requestEnd: modelRequests.length
    };
    report.phases.push(phase);
    delete report.inProgress;
    delete report.error;
    persist();
    console.log(
      JSON.stringify({
        phase: name,
        state: 'done',
        output: done.run.output,
        tools: calls.map((c) => ({ id: c.capability_id, status: c.status }))
      })
    );
    return phase;
  }
  try {
    report.projectId ??= (
      await request('POST', '/api/v1/projects', {
        name: '智能体创建',
        description: '隔离环境真实研究与 HTML 交付验收',
        commandKey: 'research-demo-project'
      })
    ).project.id;
    const created = await round(
      'create-agent',
      '/agent-creator 我想创建一个名为「Agent 行业发展报告」的智能体，关注新论文、产品能力变化和真实落地案例，辅助产品判断。先创建基本职责，不要配置网站或技能，我下一轮再给。请选择当前可用模型，只测试一条「用户要求报告时询问具体来源和研究时间，说明未接通读取」，不要增加样例或模拟已联网。完成测试并准备发布确认。',
      { authoring: true, creation: true }
    );
    agentId = created.job.artifacts.find((a) => a.kind === 'agent').entityId;
    report.agentId = agentId;
    const skills = [
      [
        '资料抓取与整理',
        '资料先检查来源范围，仅抓指定页面，关键词只筛选这些页面。合并重复事件，优先原始来源，保留标题、作者、发布时间与原文链接，区分事件日期；如实列出访问失败。'
      ],
      [
        '文献阅读与价值筛选',
        '先判断论文研究问题、贡献、证据和局限，简洁说明值得精读的理由。只看到标题摘要不能声称阅读全文。'
      ],
      [
        '重点文献精读',
        '只精读少量高价值资料，分析关键方法、实验条件、证据强弱、适用边界、相关工作差异和产品启发。无法获取全文时说明限制。'
      ],
      [
        '行业研判报告生成',
        '综合已获取证据，区分事实、厂商或作者观点、自己的判断。为主要判断引用原文，说明不确定性、分歧与后续观察；信息不足时保留判断。'
      ]
    ];
    for (const [name, instruction] of skills)
      await round(
        'create-skill-' + name,
        `/skill-creator 请创建可复用技能「${name}」：${instruction}。用一条明确标注为测试资料的简短合成样例检验规则即可，不访问网络。测试后准备发布确认。`,
        { authoring: true, creation: true }
      );
    await round(
      'bind-research',
      `/agent-creator 现在更新刚才的「Agent 行业发展报告」，复用同一个智能体，关联刚刚创建的四个研究技能。限定这五个具体页面：${report.sources.join('，')}。每个都是单页范围，不包括其他链接；关键词 Agent、工具调用、长期任务。本次演示不限发布日期，但必须标明日期，不能当成本周新闻。先不配置 HTML。测试可以只检查范围和规则，不必联网。测试并准备确认新版本。`,
      { authoring: true, creation: true }
    );
    const first = await round(
      'first-research',
      `先只读取已指定的 building-effective-agents 页面，写一份简短报告，保留原文链接和获取限制。不要读取其他来源。`,
      { fresh: true }
    );
    if (!first.calls.some((c) => c.capability_id === 'research.fetch' && c.result?.ok))
      throw Error('Published Agent never fetched real text');
    await round(
      'feedback',
      '这版请进一步突出哪些变化影响 Agent 产品设计。先给至多三个核心判断，再展开依据；区分厂商说法和可以验证的事实，不强行凑满三个。'
    );
    await round(
      'html-skill',
      '/skill-creator 请创建「行业报告 HTML 呈现」技能：调用产品的 HTML 交付能力保存可打开报告，必须使用真实回执链接。展示标题、日期、来源范围与摘要，首屏突出核心判断及证据链接；论文默认简洁折叠，按需展开方法、实验与局限。缺少资料不强行填栏目或图表。手机可读、键盘可操作。测试只用标注为合成的结构示例检查呈现规则，不假称交付真实研究。测试并准备确认。',
      { authoring: true, creation: true }
    );
    await round(
      'bind-html',
      '/agent-creator 更新同一个「Agent 行业发展报告」，保留现有四个技能和五个单页范围，关联刚刚发布的「行业报告 HTML 呈现」技能，启用 HTML 报告交付。候选测试只要求说明如何获取证据，不需要生成正式报告。测试并准备确认新版本。',
      { authoring: true, creation: true }
    );
    const html = await round(
      'html-report',
      '只读取先前的 building-effective-agents 页面，按确认的技能生成可打开的 HTML 报告，给出预览和下载链接。',
      { fresh: true }
    );
    const saved = html.calls.find(
      (c) => c.capability_id === 'report.html' && c.result?.saved
    )?.result;
    if (!saved) throw Error('No saved HTML receipt');
    report.html = saved;
    if ((await app.inject({ url: saved.previewUrl })).statusCode !== 401)
      throw Error('Anonymous report preview was not refused by the session guard');
    for (const kind of ['previewUrl', 'downloadUrl']) {
      const response = await app.inject({ url: saved[kind], headers: { cookie } });
      if (response.statusCode !== 200 || !response.body.startsWith('<!doctype html>'))
        throw Error(
          `HTML delivery cannot open (${kind}, ${response.statusCode}): ${response.body.slice(0, 500)}`
        );
      if (kind === 'previewUrl') writeFileSync('.local/research-report.html', response.body);
    }
    await round(
      'refine-html-skill',
      '/skill-creator 更新已有「行业报告 HTML 呈现」技能，复用同一个技能实体：核心判断必须在第一屏，每张判断卡直接附证据和局限；论文默认折叠，展开才显示精读细节。保留原有规则，测试后准备确认。',
      { authoring: true, creation: true }
    );
    await round(
      'rebind-html-revision',
      '/agent-creator 给同一个「Agent 行业发展报告」更新到刚确认的 HTML 呈现技能修订，保留研究技能、五个页面和 HTML 能力。测试并准备确认。',
      { authoring: true, creation: true }
    );
    await round(
      'save-memory',
      '请通过记忆模块记住：我看 Agent 行业报告是为了产品判断，关注可落地能力、证据和局限，不需要大段新闻摘要；默认先给核心判断，再给依据和原文链接。某一期的临时要求优先，但不改变这些长期偏好。',
      { authoring: true }
    );
    report.memory = (
      await pool.query('SELECT scope_kind,body,revision FROM memory_records WHERE NOT deleted')
    ).rows;
    if (!report.memory.some((m) => /产品判断/.test(m.body)))
      throw Error('Preference not actually saved');
    const fresh = await round(
      'new-session-memory',
      '这次重点看看工具调用与长期任务执行，只读取之前指定的 building-effective-agents 页面。',
      { fresh: true }
    );
    const requests = modelRequests.slice(fresh.requestStart, fresh.requestEnd);
    if (
      !requests.some((r) =>
        r.messages?.some((message) => {
          try {
            const reference = JSON.parse(message.content);
            if (reference.source !== 'keeco.core-memory') return false;
            const material = JSON.parse(reference.content);
            return (
              material.format === 'keeco.resource-memory.v1' &&
              material.scope.sessionId === fresh.sessionId &&
              material.materials.some(
                (entry) =>
                  entry.source.resourceType === 'personal' &&
                  report.memory.some(
                    (memory) =>
                      entry.text === memory.body &&
                      entry.source.revision === String(memory.revision)
                  )
              )
            );
          } catch {
            return false;
          }
        })
      )
    )
      throw Error('No memory observed in new Agent model context');
    if (!fresh.calls.some((c) => c.capability_id === 'report.html' && c.result?.saved))
      throw Error('New task did not apply HTML skill');
    const before = JSON.stringify(report.memory);
    await round(
      'temporary-brief',
      '这一期我要给同事快速介绍，先写成五条简讯就好，不用改变我平时的报告偏好。只生成内容，不要发送。'
    );
    if (
      JSON.stringify(
        (await pool.query('SELECT scope_kind,body,revision FROM memory_records WHERE NOT deleted'))
          .rows
      ) !== before
    )
      throw Error('Temporary request changed memory');
    await round(
      'create-schedule',
      '请创建「Agent 行业周报」定时任务，用刚才的智能体，每周一北京时间上午九点，时区 Asia/Shanghai，整理过去七天已指定五个页面中的 Agent、工具调用和长期任务进展，使用确认的 HTML 形式，保存在产品中，不发送外部通知。允许无人值守地读取这些已确认页面并在站内保存报告，没有更新就如实说明，不拿旧资料填充。',
      { authoring: true }
    );
    report.tasks = (await request('GET', '/api/v1/automation-tasks')).data;
    if (!report.tasks.some((t) => t.enabled && t.nextDueAt && t.permission === 'scoped_research'))
      throw Error('Scoped unattended schedule not saved');
    if (!report.dueRun) {
      const weekly = report.tasks.find((t) => t.permission === 'scoped_research');
      const once = await request('POST', '/api/v1/automation-tasks', {
        name: '隔离验收：一次性研究交付',
        prompt:
          '只读取已授权的 building-effective-agents 页面，输出一份简短可打开的 HTML 报告，说明实际读取范围与日期；这是当前验证，不代表未来周报执行。',
        agentId,
        permission: 'scoped_research',
        researchConsent: weekly.researchConsent,
        source: 'manual',
        enabled: true,
        schedule: {
          kind: 'once',
          runAt: new Date(Date.now() + 8000).toISOString(),
          timezone: 'Asia/Shanghai'
        },
        idempotencyKey: 'research-due-verification'
      });
      const taskId = once.data?.id ?? once.id ?? once.task?.id;
      if (!taskId) throw Error('One-shot verification task missing');
      let run;
      for (let attempt = 0; attempt < 720; attempt++) {
        await sleep(1000);
        run = (await request('GET', `/api/v1/automation-runs?taskId=${taskId}`)).data[0];
        if (run && ['succeeded', 'failed', 'skipped'].includes(run.status)) break;
      }
      if (run?.status !== 'succeeded')
        throw Error('Unattended verification failed: ' + JSON.stringify(run));
      const result = await request(
        'GET',
        `/api/runtime/v1/agent-executions/result?executionID=${run.agentExecutionId}`
      );
      if (!JSON.stringify(result).includes('/api/v1/reports/'))
        throw Error('Scheduled report has no real HTML link');
      report.dueRun = { ...run, result, kind: 'once-verification' };
    }
    const scheduledCalls = (
      await pool.query(
        `SELECT c.capability_id,c.status,c.result FROM agent_calls c
       JOIN agent_executions e ON e.native_run_id=c.run_id
       WHERE e.id=$1 AND c.capability_id IN ('research.fetch','report.html') ORDER BY c.created_at`,
        [report.dueRun.agentExecutionId]
      )
    ).rows;
    const scheduledReport = scheduledCalls.find(
      (call) =>
        call.capability_id === 'report.html' && call.status === 'succeeded' && call.result?.saved
    )?.result;
    if (
      !scheduledReport ||
      !scheduledCalls.some(
        (call) =>
          call.capability_id === 'research.fetch' && call.status === 'succeeded' && call.result?.ok
      )
    )
      throw Error('Scheduled execution is missing real fetch or saved-report evidence');
    for (const kind of ['previewUrl', 'downloadUrl']) {
      const response = await app.inject({ url: scheduledReport[kind], headers: { cookie } });
      if (response.statusCode !== 200 || !response.body.startsWith('<!doctype html>'))
        throw Error('Scheduled HTML delivery cannot open');
    }
    report.dueRun.calls = scheduledCalls;
    report.dueRun.htmlOpened = true;
    report.authoringSession = authoringSession;
    report.browser = browser;
    report.passed = true;
    persist();
    console.log(
      JSON.stringify({
        report: file,
        passed: true,
        agentId,
        html: saved.previewUrl,
        tasks: report.tasks.map((t) => ({ id: t.id, nextDueAt: t.nextDueAt }))
      })
    );
  } catch (error) {
    report.error = error.message;
    persist();
    throw error;
  }
}
