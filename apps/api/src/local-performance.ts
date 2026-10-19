import { lstat, opendir } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { measurePersonalDataCapacity, type PersonalDataLayout } from '@keeco/storage/local';

/** On-demand measurements. Directory scans are single-flight, bounded and cached. */
export function createLocalPerformanceReader(layout: PersonalDataLayout) {
  let previous = { cpu: process.cpuUsage(), at: performance.now() };
  let sample: { cpuPercent: number | null; memoryBytes: number; sampledAt: string } | undefined;
  let storage: { bytes: number | null; measuredAt: string; incomplete: boolean } | undefined;
  let scan: Promise<void> | undefined;
  let sampled = 0;
  let scanned = 0;
  async function measureStorage() {
    const pending = [layout.root];
    let bytes = 0;
    let count = 0;
    const deadline = performance.now() + 1500;
    try {
      while (pending.length) {
        const path = pending.pop()!;
        if (++count > 50_000 || performance.now() > deadline) {
          storage = { bytes: null, measuredAt: new Date().toISOString(), incomplete: true };
          return;
        }
        const info = await lstat(path);
        if (info.isSymbolicLink()) continue;
        if (info.isDirectory()) {
          for await (const entry of await opendir(path)) {
            if (count + pending.length >= 50_000 || performance.now() > deadline) {
              storage = { bytes: null, measuredAt: new Date().toISOString(), incomplete: true };
              return;
            }
            pending.push(join(path, entry.name));
          }
        } else if (info.isFile()) bytes += info.size;
      }
      storage = { bytes, measuredAt: new Date().toISOString(), incomplete: false };
    } catch {
      storage = { bytes: null, measuredAt: new Date().toISOString(), incomplete: true };
    }
  }
  return async () => {
    const now = performance.now();
    if (!sample || now - sampled >= 5000) {
      const cpu = process.cpuUsage();
      const elapsed = now - previous.at;
      sample = {
        // One core = 100%; values above 100% are valid for multiple cores.
        cpuPercent:
          elapsed < 500
            ? null
            : Math.max(
                0,
                ((cpu.user - previous.cpu.user + cpu.system - previous.cpu.system) /
                  (elapsed * 1000)) *
                  100
              ),
        memoryBytes: process.memoryUsage().rss,
        sampledAt: new Date().toISOString()
      };
      previous = { cpu, at: now };
      sampled = now;
    }
    if (!scan && (!storage || now - scanned >= 60_000)) {
      scanned = now;
      scan = measureStorage().finally(() => {
        scan = undefined;
      });
    }
    if (scan) await scan;
    const disk = await measurePersonalDataCapacity(layout.root).catch(() => null);
    return { scope: 'local-backend' as const, ...sample, storage, disk };
  };
}
