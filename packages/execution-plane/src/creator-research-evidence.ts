/** The judge needs the same retrieved text the candidate saw, not just page
 * metadata. This is bounded by research.fetch and remains untrusted evidence.
 * Creator model receipts summarize it; full source evidence stays host-owned. */
export function creatorResearchEvidence(tool: string, invoked: boolean, output: unknown) {
  const record = output && typeof output === 'object' ? (output as Record<string, unknown>) : {};
  return {
    tool,
    invoked,
    ...Object.fromEntries(
      [
        'url',
        'finalUrl',
        'statusCode',
        'ok',
        'coverage',
        'limitation',
        'metadata',
        'body',
        'truncated',
        'retrievedAt',
        'contentType',
        'saved',
        'previewUrl',
        'downloadUrl',
        'artifactId',
        'name',
        'error'
      ]
        .filter((key) => key in record)
        .map((key) => [key, record[key]])
    )
  };
}
