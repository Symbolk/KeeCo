import type { MetricDefinition } from '../ops-service-monitor.js';

/** Observes the application's existing connection; never opens another database. */
export interface DatabaseMonitor {
  readonly id: string;
  readonly containerServices: string[];
  readonly metrics: MetricDefinition[];
  metadata(): Promise<{ version: string | null; startedAt: string | null }>;
  reachable(): Promise<boolean>;
  sample(): Promise<Record<string, number>>;
}
