/** Retry only idempotent database operations after a transport interruption.
 * The callback must retain its input/call identity, payload and writer fence;
 * never put a model request or tool invocation inside this boundary. */
export async function confirmCommit<T>(commit: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await commit();
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (
        attempt >= 2 ||
        typeof code !== 'string' ||
        ![
          'ECONNRESET',
          'ECONNABORTED',
          'EPIPE',
          'ETIMEDOUT',
          '08000',
          '08003',
          '08006',
          '57P01',
          '57P02',
          '57P03'
        ].includes(code)
      )
        throw error;
    }
  }
}
