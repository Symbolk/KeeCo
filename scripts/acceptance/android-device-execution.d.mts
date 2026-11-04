export function validateIsolation(request: unknown, device: unknown, packageDump: string): void;
export function performanceGate(
  budgets: { targets?: readonly unknown[] },
  samples: readonly unknown[]
): { status: 'unmeasured'; reason: string };
export function collectBaseline(
  manifestPath?: string,
  outputPath?: string
): {
  report: {
    schemaVersion: number;
    collectedAt: string;
    status: 'blocked' | 'environment_collected';
    budgetsDigest: string;
    performance: ReturnType<typeof performanceGate>;
    samples: unknown[];
    raw: Record<string, string>;
    unavailable: string[];
    reason?: string;
  };
  destination: string;
};
