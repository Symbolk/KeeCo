import { setTimeout } from 'node:timers';
// Imported only by the isolated Creator harness. Every write uses its TEST
// schema, cookie and attachment directory; no independent shared-DB fallback.
export async function runOptimizerScenarios({
  request,
  submit,
  wait,
  scenarios,
  pool,
  peerDenied,
  pauseReview = false
}) {
  const results = [];
  for (const kind of ['skill', 'agent']) {
    const created = scenarios.find((s) => s.command === `${kind}-creator`);
    const creation = (await request('GET', `/api/v1/sessions/${created.sessionId}/creations`))
      .creations[0];
    const target = creation.artifacts.find((a) => a.kind === kind);
    await submit(`/${kind}-optimize 优化此${kind === 'skill' ? '技能' : '智能体'}的质量`, {
      sessionId: created.sessionId
    });
    await wait(created.sessionId);
    const base = `/api/v1/sessions/${created.sessionId}/optimizations`;
    const collecting = (await request('GET', base)).optimizations.at(-1);
    if (collecting.state !== 'collecting')
      throw Error('Optimizer command did not create a collecting card');
    await peerDenied(base);
    const cases = ['train', 'holdout'].flatMap((partition) =>
      Array.from({ length: 8 }, (_, i) => ({
        id: `${partition}-${i}`,
        partition,
        prompt: `OPTIMIZER-FIXTURE ${kind} ${partition} ${i}`,
        checks: [{ kind: 'exact', value: 'OK' }],
        critical: true
      }))
    );
    const suite = await request('POST', `${base}/suites`, { name: `${kind} 独立验收套件`, cases });
    const ready = (
      await request('POST', `${base}/${collecting.id}/configure`, {
        expectedVersion: collecting.version,
        targetId: target.entityId,
        suiteId: suite.id,
        budget: { maxIterations: 2, maxModelCalls: 50, maxTokens: 500000, maxWallTimeMs: 120000 }
      })
    ).optimization;
    if (ready.state !== 'ready' || JSON.stringify(ready).includes('OPTIMIZER-FIXTURE'))
      throw Error('Configuration or hidden-set projection failed');
    await request('POST', `${base}/${ready.id}/run`, { expectedVersion: ready.version });
    let reviewed;
    for (let i = 0; i < 240; i++) {
      await new Promise((r) => setTimeout(r, 250));
      reviewed = (await request('GET', base)).optimizations.find((j) => j.id === ready.id);
      if (!['ready', 'running'].includes(reviewed.state)) break;
    }
    if (reviewed.state !== 'reviewing')
      throw Error('Optimizer failed gate: ' + JSON.stringify(reviewed));
    if (
      reviewed.receipt ||
      !reviewed.final.eligible ||
      reviewed.final.baseline.score !== 0 ||
      reviewed.final.candidate.score !== 1
    )
      throw Error('Unconfirmed adoption or incorrect measured evidence');
    const persisted = (
      await pool.query('SELECT body FROM session_optimizations WHERE id=$1', [ready.id])
    ).rows[0].body;
    if (
      !persisted.pin.code?.artifacts.length ||
      persisted.executions.length !== 32 ||
      persisted.usage.calls !== 34
    )
      throw Error('Missing archive, durable trial receipts or budget accounting');
    if (pauseReview && kind === 'agent') {
      results.push({
        kind,
        sessionId: created.sessionId,
        jobId: ready.id,
        preparedForBrowser: true
      });
      break;
    }
    const decision = {
      reviewId: reviewed.review.id,
      digest: reviewed.review.digest,
      decision: 'adopt',
      text: '确认采用优化'
    };
    await peerDenied(`${base}/${ready.id}/decision`, decision);
    const adopted = (await request('POST', `${base}/${ready.id}/decision`, decision)).optimization;
    if (
      adopted.state !== 'adopted' ||
      adopted.receipt.entityId !== target.entityId ||
      adopted.receipt.revisionId === target.publication.revisionId
    )
      throw Error(
        'Did not adopt a new revision on the original entity: ' + JSON.stringify(adopted)
      );
    const replay = (
      await request('POST', `${base}/${ready.id}/decision`, { ...decision, text: undefined })
    ).optimization;
    if (replay.receipt.revisionId !== adopted.receipt.revisionId)
      throw Error('Adoption is not idempotent');
    await submit('OPTIMIZER-FIXTURE ordinary task', {
      sessionId: created.sessionId,
      ...(kind === 'agent'
        ? { agentId: target.entityId }
        : { skills: [{ skillId: target.entityId, revisionId: adopted.receipt.revisionId }] })
    });
    await wait(created.sessionId);
    const used = (
      await pool.query(
        'SELECT r.binding,r.output FROM sessions s JOIN agent_runs r ON r.id=s.main_run_id WHERE s.id=$1',
        [created.sessionId]
      )
    ).rows[0];
    if (
      !used.output?.includes('OK') ||
      (kind === 'agent'
        ? used.binding.agent?.revisionId !== adopted.receipt.revisionId
        : !used.binding.skills.some((s) => s.revisionId === adopted.receipt.revisionId))
    )
      throw Error('Adopted revision was not usable in original Session');
    results.push({
      kind,
      sessionId: created.sessionId,
      jobId: ready.id,
      targetId: target.entityId,
      baseRevisionId: target.publication.revisionId,
      adoptedRevisionId: adopted.receipt.revisionId,
      calls: reviewed.usage.calls,
      development: reviewed.candidates[0].development.score,
      holdout: reviewed.final.candidate.score,
      humanDecision: true,
      peerDenied: true,
      originalSessionUse: true
    });
  }
  return results;
}
