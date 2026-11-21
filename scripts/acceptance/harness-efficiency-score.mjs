// Keep grading independent of the inference run so recorded receipts can be audited.
export function scoreHarnessTask({ id, turns, tools }) {
  if (
    turns.length !== (id === 'history' ? 3 : 1) ||
    turns.some((turn) => turn.status !== 'succeeded' || turn.publicAnswerCopies > 1) ||
    tools.some((tool) => !tool.ok)
  )
    return false;
  const final = turns.at(-1).final?.trim() ?? '';
  if (id === 'graph') {
    const child = tools.filter((t) => t.name === 'agent.executePlan');
    return (
      final === 'MICA-742，37' &&
      child.length === 1 &&
      child[0].graphStatus === 'succeeded' &&
      !!child[0].childRunId &&
      child[0].observedText &&
      child[0].graphNodes?.length === 3 &&
      child[0].graphNodes.every(
        (n) => n.status === 'succeeded' && n.operation === 'session.resource.read'
      )
    );
  }
  if (id === 'attachment')
    return tools.length === 0 && final === 'MICA-742，37' && turns[0].intermediateReplies === 0;
  if (id === 'direct')
    return tools.length === 0 && /^96(?:\.0+)?[，,、\s]+98\.4[，,、\s]+2\.4$/.test(final);
  if (id === 'planned')
    return (
      tools.every((tool) => ['agent.plan', 'agent.finish'].includes(tool.name)) &&
      tools.some((t) => t.ok && t.name === 'agent.plan' && t.plannedSteps?.length === 2) &&
      tools.some((t) => t.ok && t.name === 'agent.finish' && t.finishStatus === 'completed') &&
      /^A\s*[=＝]\s*66\s*[，,]\s*B\s*[=＝]\s*63$/.test(final)
    );
  if (id === 'history')
    return (
      tools.length === 0 &&
      turns.slice(0, -1).every((turn) => turn.final?.trim() === '收到') &&
      ['QUARTZ-716', 'LIME-39', '待复核'].every((fact) => final.includes(fact))
    );

  const catalog = tools.filter(
    (tool) =>
      tool.ok &&
      (tool.name === 'office.listthemes' ||
        (tool.name === 'session.office' && tool.operation === 'listthemes'))
  );
  // These fixtures request one specific catalog lookup. A different operation,
  // a second discovery or another lookup is measurable wasted work here.
  const searches = tools.filter((tool) => tool.name === 'tools.load');
  if (
    ['office', 'readback'].includes(id) &&
    (turns[0].intermediateReplies !== 0 ||
      turns[0].intermediatePreviews !== 0 ||
      searches.length !== 1 ||
      catalog.length !== 1 ||
      !(catalog[0].modelResultCharacters > 0 && catalog[0].modelResultCharacters <= 4096) ||
      tools.indexOf(searches[0]) > tools.indexOf(catalog[0]) ||
      tools.some(
        (tool) =>
          tool !== searches[0] &&
          tool !== catalog[0] &&
          !(id === 'readback' && tool.name === 'agent.result') &&
          !(
            tool === tools.at(-1) &&
            tool.name === 'agent.finish' &&
            tool.finishStatus === 'completed'
          )
      ))
  )
    return false;
  const ids = new Set(catalog.flatMap((tool) => tool.themeIds ?? []));
  if (id === 'office') {
    const answer = final.split(/[，,、\s]+/);
    return (
      answer.length === 2 && new Set(answer).size === 2 && answer.every((value) => ids.has(value))
    );
  }
  if (id === 'readback') {
    const pages = tools.filter((tool) => tool.name === 'agent.result');
    if (
      pages.length !== 1 ||
      tools.indexOf(pages[0]) < tools.indexOf(catalog[0]) ||
      !(pages[0].modelResultCharacters > 0 && pages[0].modelResultCharacters <= 4096)
    )
      return false;
    return pages.some(
      (tool) =>
        tool.ok &&
        tool.name === 'agent.result' &&
        tool.part === 'result' &&
        tool.sourceCallId &&
        catalog.some(
          (source) =>
            tools.indexOf(source) < tools.indexOf(tool) &&
            source.callId === tool.sourceCallId &&
            source.name === tool.sourceTool &&
            source.themeIds.some((id) => tool.idsInReadPage?.includes(id) && final.includes(id))
        )
    );
  }
  throw new Error('Unknown harness benchmark task');
}

// Regrade stored reports without another provider request.
if (import.meta.main) {
  const { readFile } = await import('node:fs/promises');
  if (!process.argv[2]) throw new Error('Pass one or more recorded benchmark JSON paths');
  for (const path of process.argv.slice(2)) {
    const report = JSON.parse(await readFile(path, 'utf8'));
    for (const result of report.results) {
      const calls = result.providerCalls;
      const complete = calls.length > 0 && calls.every((call) => call.usage?.total != null);
      console.log(
        JSON.stringify({
          path,
          id: result.id,
          taskDigest: report.taskDigest,
          passed: scoreHarnessTask(result),
          elapsedMs: result.elapsedMs,
          providerCalls: calls.length,
          ledgerCalls: result.usage.length,
          input: complete ? calls.reduce((sum, call) => sum + call.usage.input, 0) : null,
          output: complete ? calls.reduce((sum, call) => sum + call.usage.output, 0) : null,
          total: complete ? calls.reduce((sum, call) => sum + call.usage.total, 0) : null,
          cachedInput:
            complete && calls.every((call) => call.usage.cached != null)
              ? calls.reduce((sum, call) => sum + call.usage.cached, 0)
              : null,
          ledgerTotal: result.usage.every((row) => row.usage?.totalTokens != null)
            ? result.usage.reduce((sum, row) => sum + row.usage.totalTokens, 0)
            : null
        })
      );
    }
  }
}
