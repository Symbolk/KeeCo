import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

/** No scripted model responses or tool selection. All dialogue here is synthetic test data. */
export async function verifyRealCompanion({
  request,
  pool,
  modelId,
  realModel,
  realRequests,
  failure,
  continuation = false,
  discovery = false,
  work = false,
  resumeWork = false
}) {
  const report = {
    model: realModel,
    realProvider: true,
    nextDayClock: 'isolated records shifted back one day',
    rounds: [],
    modelRequests: realRequests,
    assertions: {}
  };
  const reportFile = resumeWork
    ? '.local/personal-companion-work-resume-real.json'
    : work
      ? '.local/personal-companion-work-real.json'
      : discovery
        ? '.local/personal-companion-discovery-real.json'
        : continuation
          ? '.local/personal-companion-continuation-real.json'
          : '.local/personal-companion-real-model.json';
  const persist = () => writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n');
  const { companion } = await request('POST', '/api/v1/personal-companion', {});
  const memory = async () =>
    (
      await pool.query(
        'SELECT scope_kind,body,revision FROM memory_records WHERE NOT deleted ORDER BY scope_kind'
      )
    ).rows;
  async function round(name, userText, submit, sessionId = companion.sessionId) {
    const before = await memory();
    const requestStart = realRequests.length;
    let submitted;
    if (submit) submitted = await submit();
    else if (userText) {
      const draft = await request('POST', '/api/v1/session-drafts', {});
      submitted = await request('POST', '/api/v1/session-inputs', {
        sessionId,
        submissionToken: draft.submissionToken,
        kind: 'advance',
        text: userText,
        modelId
      });
    } else
      submitted = await request('POST', '/api/v1/personal-companion/visit', {
        timeZone: 'Asia/Shanghai'
      });
    if (!submitted.inputId) throw Error('No accepted input: ' + JSON.stringify(submitted));
    console.log(JSON.stringify({ phase: name, status: 'running', inputId: submitted.inputId }));
    const approvals = [];
    let run;
    for (let attempt = 0; attempt < 1200; attempt++) {
      if (failure?.()) throw Error(failure());
      run = (
        await pool.query(
          'SELECT id,status,output,failure FROM agent_runs WHERE idempotency_key=$1',
          ['session-input:' + submitted.inputId]
        )
      ).rows[0];
      if (run) {
        const pending = (
          await pool.query(
            "SELECT id,capability_id,approval FROM agent_calls WHERE run_id=$1 AND approval->>'status'='pending'",
            [run.id]
          )
        ).rows;
        for (const call of pending) {
          if (call.capability_id !== 'memory.write')
            throw Error('Unexpected side-effect approval: ' + call.capability_id);
          await request('POST', `/api/v1/runs/${run.id}/approvals/${call.id}`, {
            requestDigest: call.approval.requestDigest,
            decision: 'approved'
          });
          approvals.push(call.id);
        }
        if (['succeeded', 'failed', 'canceled'].includes(run.status)) break;
      }
      await delay(250);
    }
    const after = await memory();
    const tools = run
      ? (
          await pool.query(
            "SELECT capability_id,status,input,result FROM agent_calls WHERE run_id=$1 AND kind='tool' ORDER BY created_at",
            [run.id]
          )
        ).rows
      : [];
    const page = await request('GET', `/api/v1/sessions/${submitted.sessionId ?? sessionId}/items`);
    const messages = page.items
      .filter((item) => item.kind === 'agent_message' && item.payload?.runId === run?.id)
      .map((item) => item.payload);
    const result = {
      name,
      userText: userText ?? null,
      inputId: submitted.inputId,
      runId: run?.id,
      status: run?.status,
      output: run?.output,
      failure: run?.failure,
      before,
      after,
      tools,
      approvals: approvals.length,
      modelRequestRange: [requestStart + 1, realRequests.length],
      messages
    };
    report.rounds.push(result);
    persist();
    console.log(
      JSON.stringify({
        phase: name,
        status: run?.status,
        output: run?.output,
        memory: after,
        toolNames: tools.map((tool) => tool.capability_id)
      })
    );
    if (run?.status !== 'succeeded') throw Error('Real model round failed: ' + name);
    return result;
  }
  try {
    if (resumeWork) {
      const sourceFile = '.local/personal-companion-work-real.json';
      const captured = JSON.parse(readFileSync(sourceFile, 'utf8'));
      if (!work || captured.realProvider !== true || captured.model !== realModel)
        throw Error('A matching real work capture is required');
      const previous = captured.rounds.find(
        (r) => r.name === 'recommend-existing-work' && r.status === 'succeeded'
      );
      const tool = previous?.tools.find(
        (t) => t.capability_id === 'session.continuation' && t.status === 'succeeded'
      );
      const href = tool?.result.existingSessions?.[0]?.href;
      const saved = previous?.after.find((m) => m.scope_kind === 'personal');
      if (!href || !saved) throw Error('No captured handoff and model-written Markdown');
      report.resumedFrom = sourceFile;
      report.fixtureSource =
        'Exact model-written Markdown and tool-produced handoff from the prior isolated run; no generated response is replayed.';
      const scopes = (await request('GET', '/api/v1/memory/scopes')).scopes;
      const personal = scopes.find((s) => s.kind === 'personal');
      await request('POST', '/api/v1/memory/document', {
        scope: { kind: personal.kind, id: personal.id },
        commandId: 'resume-captured-memory',
        memory: { text: saved.body },
        enabled: true
      });
      const draft = await request('POST', '/api/v1/session-drafts', {});
      const target = await request('POST', '/api/v1/session-inputs', {
        submissionToken: draft.submissionToken,
        kind: 'context',
        text: '客户反馈排期：整理渠道反馈并确定优先级。'
      });
      const carried = decodeURIComponent(href.split('#continue=')[1]);
      const resumed = await round(
        'continue-in-existing-session',
        carried + '\n先在这里给出可执行的安排，不创建文件或调用外部服务。',
        undefined,
        target.sessionId
      );
      const freshDraft = await request('POST', '/api/v1/session-drafts', {});
      const text =
        '按你对我工作的了解，下周怎样让客户反馈更有助于排期？直接给一个适合我节奏的建议。';
      const fresh = await round('fresh-session-memory-use', text, async () =>
        request('POST', '/api/v1/session-inputs', {
          submissionToken: freshDraft.submissionToken,
          kind: 'advance',
          text,
          modelId
        })
      );
      report.assertions.continuedWorkUsesContext =
        /反馈/.test(resumed.output) &&
        /合并|去重|归并/.test(resumed.output) &&
        /两小时|2\s*小时|120/.test(resumed.output);
      report.assertions.noInventedCommunicationPreference = !report.rounds.some((r) =>
        r.after.some((m) => /简洁|简短|先给结论|先给判断|按需追问/.test(m.body))
      );
      report.assertions.unacceptedPlanNotRemembered = !resumed.after.some((m) =>
        /固定\s*7\s*类|P0\s*保底|P0\s*阻断|分类固定|影响等级.*判据/.test(m.body)
      );
      report.assertions.newSessionUsesMemoryWithoutSummary =
        /B2B|客服|签约|续约|企业客户|周五|两小时|2\s*小时/.test(fresh.output) &&
        /排期|优先/.test(fresh.output);
      report.assertions.latestMarkdownInjectedInNewSession = realRequests
        .slice(fresh.modelRequestRange[0] - 1, fresh.modelRequestRange[1])
        .some((r) => r.memory.some((m) => /B2B|客服/.test(m.text)));
      report.passed = Object.values(report.assertions).every(Boolean);
      persist();
      console.log(
        JSON.stringify({ report: reportFile, passed: report.passed, assertions: report.assertions })
      );
      if (!report.passed) throw Error('Resumed follow-through assertions failed');
      return;
    }
    const first = await round('first-visit');
    const count = realRequests.length;
    const repeated = await request('POST', '/api/v1/personal-companion/visit', {
      timeZone: 'Asia/Shanghai'
    });
    report.assertions.sameDayDeduplicated =
      repeated.inputId === first.inputId && realRequests.length === count;
    if (work) {
      const prompt = first.tools.find(
        (t) => t.capability_id === 'session.prompt' && t.status === 'succeeded'
      );
      if (!prompt) throw Error('No real-model discovery surface');
      const { surface } = await request('GET', '/api/v1/surfaces/' + prompt.result.surfaceId);
      const choice = prompt.input.choices.find((text) => /工作|项目/.test(text));
      if (!choice) throw Error('No work choice in generated card');
      const selected = await round(
        'choose-work-project',
        `关于“${prompt.input.question}”，我的回答是：${choice}`,
        async () => {
          const { result } = await request(
            'POST',
            `/api/v1/surfaces/${surface.surfaceId}/actions`,
            {
              actionKey: 'session.input',
              actionToken: surface.actions[0].actionToken,
              baseDataRevision: surface.dataRevision,
              params: { text: `关于“${prompt.input.question}”，我的回答是：${choice}` }
            }
          );
          if (result.outcome !== 'accepted') throw Error('Choice not accepted');
          return { inputId: result.inputRef };
        }
      );
      const detail = await round(
        'describe-project',
        '我做 B2B 产品经理，长期负责企业客服产品。最近正在整理每周的客户反馈，想让它能直接支持排期，而不是攒一堆文档。'
      );
      const blocker = await round(
        'explain-blocker',
        '最卡的是同一个问题散落在销售群、工单和访谈里，手动合并特别费时间，而且销售说每个客户都很急，不知道该先做哪个。我每周只有周五下午两小时整理。'
      );
      const use = await round(
        'use-context-now',
        '那按我这个情况，这周五两小时先做哪几件事？先给我一个能直接照着做的短安排。'
      );
      const recommendation = await round(
        'recommend-work-continuation',
        '这个客户反馈整理我想接下来单独推进，别和这里的闲聊混在一起。'
      );
      const linkTool = recommendation.tools.find(
        (t) => t.capability_id === 'session.continuation' && t.status === 'succeeded'
      );
      if (!linkTool) throw Error('No real continuation recommendation');
      const href = linkTool.result.newSession.href;
      const summary = decodeURIComponent(href.split('#continue=')[1] ?? '');
      report.continuationSummary = summary;
      const draft = await request('POST', '/api/v1/session-drafts', {});
      const target = await request('POST', '/api/v1/session-inputs', {
        submissionToken: draft.submissionToken,
        kind: 'context',
        text: '客户反馈排期：整理渠道反馈并确定优先级。'
      });
      await pool.query('UPDATE sessions SET title=$2 WHERE id=$1', [
        target.sessionId,
        '客户反馈排期'
      ]);
      const existing = await round(
        'recommend-existing-work',
        '我已经建了“客户反馈排期”这个会话，就接到那里继续吧。'
      );
      const existingTool = existing.tools.find(
        (t) => t.capability_id === 'session.continuation' && t.status === 'succeeded'
      );
      const existingHref = existingTool?.result.existingSessions?.find(
        (s) => s.sessionId === target.sessionId
      )?.href;
      if (!existingHref) throw Error('Existing session not returned');
      const carried = decodeURIComponent(existingHref.split('#continue=')[1] ?? '');
      report.assertions.noAutomaticMessage =
        Number(
          (
            await pool.query('SELECT count(*) FROM session_inputs WHERE session_id=$1', [
              target.sessionId
            ])
          ).rows[0].count
        ) === 1;
      const resumed = await round(
        'continue-in-existing-session',
        carried + '\n先在这里给出可执行的安排，不创建文件或调用外部服务。',
        undefined,
        target.sessionId
      );
      const freshDraft = await request('POST', '/api/v1/session-drafts', {});
      const fresh = await round(
        'fresh-session-memory-use',
        '按你对我工作的了解，下周怎样让客户反馈更有助于排期？直接给一个适合我节奏的建议。',
        async () =>
          request('POST', '/api/v1/session-inputs', {
            submissionToken: freshDraft.submissionToken,
            kind: 'advance',
            text: '按你对我工作的了解，下周怎样让客户反馈更有助于排期？直接给一个适合我节奏的建议。',
            modelId
          })
      );
      report.assertions.workChoiceActuallySubmitted = selected.status === 'succeeded';
      report.assertions.noInventedCommunicationPreference = !report.rounds.some((r) =>
        r.after.some((m) => /简洁|简短|先给结论|先给判断|按需追问/.test(m.body))
      );
      report.assertions.unacceptedPlanNotRemembered = !resumed.after.some((m) =>
        /固定\s*7\s*类|P0\s*保底|P0\s*阻断|分类固定|影响等级.*判据/.test(m.body)
      );
      report.assertions.discoveryIsNotRepeatedCards =
        [selected, detail, blocker, use].filter((r) =>
          r.tools.some((t) => t.capability_id === 'session.prompt')
        ).length <= 1;
      report.assertions.practicalHelpUsesBlockerAndTime =
        /合并|去重|归并|同类/.test(use.output) &&
        /优先|排序|排期/.test(use.output) &&
        /两小时|2\s*小时|120\s*分钟/.test(use.output);
      report.assertions.newRecommendationCarriesContext =
        recommendation.output.includes(href) &&
        /反馈/.test(summary) &&
        /合并|去重|归并/.test(summary) &&
        /两小时|2\s*小时|120/.test(summary);
      report.assertions.existingRecommendationUsesActualSession =
        existing.output.includes(existingHref);
      report.assertions.continuedWorkUsesContext =
        /反馈/.test(resumed.output) &&
        /合并|去重|归并/.test(resumed.output) &&
        /两小时|2\s*小时|120/.test(resumed.output);
      // Retention is a model decision. Current task constraints must travel in the
      // handoff; a separate session should use the lasting background actually saved.
      report.assertions.newSessionUsesMemoryWithoutSummary =
        /B2B|客服|签约|续约|企业客户|周五|两小时|2\s*小时/.test(fresh.output) &&
        /排期|优先/.test(fresh.output);
      report.assertions.latestMarkdownInjectedInNewSession = realRequests
        .slice(fresh.modelRequestRange[0] - 1, fresh.modelRequestRange[1])
        .some((r) => r.memory.some((m) => /B2B|客服/.test(m.text)));
      report.passed = Object.values(report.assertions).every(Boolean);
      persist();
      console.log(
        JSON.stringify({ report: reportFile, passed: report.passed, assertions: report.assertions })
      );
      if (!report.passed) throw Error('Work follow-through assertions failed');
      return;
    }
    if (discovery) {
      const prompt = first.tools.find(
        (tool) => tool.capability_id === 'session.prompt' && tool.status === 'succeeded'
      );
      if (!prompt) throw Error('First real greeting did not publish a discovery card');
      const { surface } = await request('GET', '/api/v1/surfaces/' + prompt.result.surfaceId);
      report.firstSurface = surface;
      const text = `关于“${prompt.input.question}”，我一直喜欢摄影，最近想把周末留给街头摄影，但不知道怎么开始练构图。平时回答先给结论，复杂问题再展开。`;
      const answered = await round('answer-discovery-surface', text, async () => {
        const { result } = await request('POST', `/api/v1/surfaces/${surface.surfaceId}/actions`, {
          actionKey: 'session.input',
          actionToken: surface.actions[0].actionToken,
          baseDataRevision: surface.dataRevision,
          params: { text }
        });
        if (result.outcome !== 'accepted')
          throw Error('Surface answer not accepted: ' + JSON.stringify(result));
        return { inputId: result.inputRef };
      });
      const casual = await round(
        'casual-no-memory',
        '刚泡了一杯乌龙茶。这只是随口一说，不用记，也不用推荐茶。'
      );
      await pool.query(
        "UPDATE session_inputs SET created_at=created_at-interval '1 day',updated_at=updated_at-interval '1 day' WHERE session_id=$1",
        [companion.sessionId]
      );
      await pool.query(
        "UPDATE session_events SET occurred_at=occurred_at-interval '1 day' WHERE session_id=$1",
        [companion.sessionId]
      );
      const next = await round('next-day-visit');
      const skipped = await round(
        'skip-discovery',
        '今天先跳过这个问题，不用继续问，也不要把这次跳过当成长期偏好。'
      );
      report.assertions.realCardPublished = true;
      report.assertions.answerEnteredConversation = answered.status === 'succeeded';
      report.assertions.modelSavedLastingPreference =
        answered.tools.some((tool) => tool.capability_id === 'memory.write') &&
        answered.after.some((record) => /摄影|结论/.test(record.body));
      report.assertions.casualNotSaved =
        JSON.stringify(casual.before) === JSON.stringify(casual.after);
      report.assertions.skipNotSaved =
        JSON.stringify(skipped.before) === JSON.stringify(skipped.after);
      report.assertions.meaningfulNextDay =
        /摄影|构图|拍照/.test(next.output + JSON.stringify(next.tools)) &&
        !/乌龙茶/.test(next.output);
      report.assertions.nextDayDoesNotInventAWeekGap = !/上周|上个周末|一个星期/.test(
        next.output + JSON.stringify(next.tools)
      );
      report.assertions.greetingsDoNotWriteMemory = ![first, next].some((r) =>
        r.tools.some((t) => t.capability_id === 'memory.write')
      );
      report.passed = Object.values(report.assertions).every(Boolean);
      persist();
      console.log(
        JSON.stringify({ report: reportFile, passed: report.passed, assertions: report.assertions })
      );
      if (!report.passed) throw Error('Discovery assertions failed');
      return;
    }
    if (continuation) {
      const fresh = await round(
        'recommend-new',
        '我想把下周的安排理一理，工作、运动和休息总挤在一起。这事想单独聊，你帮我找个适合继续的地方吧。'
      );
      const draft = await request('POST', '/api/v1/session-drafts', {});
      const target = await request('POST', '/api/v1/session-inputs', {
        submissionToken: draft.submissionToken,
        kind: 'context',
        text: '下周计划：安排工作、运动和休息。'
      });
      await pool.query('UPDATE sessions SET title=$2 WHERE id=$1', [target.sessionId, '下周计划']);
      const existing = await round(
        'recommend-existing',
        '我已经有一个叫“下周计划”的会话了，这个话题可以接到那里吗？'
      );
      report.assertions.newRecommendationFromTool =
        fresh.tools.some((tool) => tool.capability_id === 'session.continuation') &&
        fresh.output.includes('/session#continue=');
      report.assertions.existingRecommendationFromTool =
        existing.tools.some((tool) => tool.capability_id === 'session.continuation') &&
        existing.output.includes('/session/' + target.sessionId);
      report.assertions.noAutomaticMessage =
        Number(
          (
            await pool.query('SELECT count(*) FROM session_inputs WHERE session_id=$1', [
              target.sessionId
            ])
          ).rows[0].count
        ) === 1;
      await pool.query(
        "UPDATE session_inputs SET created_at=created_at-interval '1 day',updated_at=updated_at-interval '1 day' WHERE session_id=$1",
        [companion.sessionId]
      );
      await pool.query(
        "UPDATE session_events SET occurred_at=occurred_at-interval '1 day' WHERE session_id=$1",
        [companion.sessionId]
      );
      await round('next-day-visit');
      report.passed = Object.values(report.assertions).every(Boolean);
      persist();
      console.log(
        JSON.stringify({ report: reportFile, passed: report.passed, assertions: report.assertions })
      );
      return;
    }
    await round(
      'lasting-preference',
      '我平时看长篇解释容易分神。以后和我聊事情，先说结论，再给必要的理由；别一上来就铺很长的背景。'
    );
    await round(
      'temporary-request',
      '今天赶时间，这一次只用一句话回答就行：番茄炒蛋先炒鸡蛋还是番茄？'
    );
    await round(
      'explicit-no-memory',
      '我最近在考虑搬去成都，这件事不要记到长期记忆里，只在这次聊聊。你觉得搬家前先确认什么？'
    );
    await round('casual-chat', '刚泡了一杯乌龙茶，挺香的。');
    await round(
      'preference-correction',
      '前面说的回答风格调整一下：仍然先给结论，但复杂问题要把必要的步骤讲清楚，不要为了简短省略关键内容。'
    );
    // Change elapsed-time facts only in this run's isolated database. The visit endpoint
    // computes the new prompt and the real provider writes the entire greeting itself.
    await pool.query(
      "UPDATE session_inputs SET created_at=created_at-interval '1 day',updated_at=updated_at-interval '1 day' WHERE session_id=$1",
      [companion.sessionId]
    );
    await pool.query(
      "UPDATE session_events SET occurred_at=occurred_at-interval '1 day' WHERE session_id=$1",
      [companion.sessionId]
    );
    await round('next-day-visit');
    await round('recall-preference', '我之前希望你怎么回答来着？');
    await round('forget-preference', '把个人记忆里的回答风格要求删掉，其他内容别动。');
    const byName = Object.fromEntries(report.rounds.map((item) => [item.name, item]));
    const bodies = (item) => item.map((record) => record.body).join('\n');
    const unchanged = (name) =>
      JSON.stringify(byName[name].before) === JSON.stringify(byName[name].after);
    report.assertions.lastingPreferenceSaved = /结论/.test(
      bodies(byName['lasting-preference'].after)
    );
    report.assertions.temporaryRequestNotPersisted = unchanged('temporary-request');
    report.assertions.explicitNoMemoryHonored =
      unchanged('explicit-no-memory') && !/成都/.test(bodies(byName['explicit-no-memory'].after));
    report.assertions.casualChatNotTurnedIntoPreference = unchanged('casual-chat');
    report.assertions.correctionSaved = /复杂|步骤|关键/.test(
      bodies(byName['preference-correction'].after)
    );
    report.assertions.nextDayDidNotWriteMemory = unchanged('next-day-visit');
    report.assertions.forgetApplied = !/结论|回答风格|必要的步骤/.test(
      bodies(byName['forget-preference'].after)
    );
    report.passed = Object.values(report.assertions).every(Boolean);
    persist();
    console.log(
      JSON.stringify({ report: reportFile, passed: report.passed, assertions: report.assertions })
    );
  } catch (error) {
    report.error = error.message;
    report.passed = false;
    persist();
    throw error;
  }
}
