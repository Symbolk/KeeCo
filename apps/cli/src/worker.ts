import { Context, type Fiber } from 'cordis';
import { createAutomationPlugin } from '@keeco/automation';
import type { ExecutionWorkerOptions } from '@keeco/execution-plane';
import type { AppConfig } from '@keeco/config';
import { composeExecutionWorker, runExecutionWorker } from '@keeco/execution-plane';
import type { ServiceObservation } from '@keeco/agent-runtime';

/**
 * `keeco worker` (O06/P17): the independent execution worker — the same
 * domain service, store contract and admission semantics as the API's
 * in-process pump, running as its own process so execution capacity scales
 * independently of the Gateway.
 *
 *   keeco worker [--config file]            run until SIGINT/SIGTERM, then drain
 *   keeco worker --once [--config file]     one recover+dispatch pass, then exit
 *   keeco worker --trusted-local            single-operator profile WITHOUT the
 *                                           binding authority (never in an
 *                                           authenticated deployment)
 *
 * Observations are bounded JSON lines on stderr; no credential values are
 * ever logged.
 */
export async function workerCommand(args: string[], config: AppConfig): Promise<void> {
  const trustedLocal = args.includes('--trusted-local');
  const once = args.includes('--once');
  const unknown = args.filter(
    (arg) => arg.startsWith('-') && arg !== '--trusted-local' && arg !== '--once'
  );
  if (unknown.length > 0)
    throw new Error(`Unknown worker option: ${unknown[0]} (worker --once | --trusted-local)`);
  const onObservation = (observation: ServiceObservation) =>
    console.error(
      JSON.stringify({
        layer: observation.layer,
        level: observation.level,
        component: observation.component,
        name: observation.name,
        message: observation.message,
        ...(observation.runId ? { runId: observation.runId } : {}),
        ...(observation.callId ? { callId: observation.callId } : {})
      })
    );
  const context = new Context();
  let automationFiber: Fiber | null = null;
  const mountAutomation: NonNullable<ExecutionWorkerOptions['mountAutomation']> = async (
    execution,
    pool
  ) => {
    automationFiber = context.plugin(createAutomationPlugin({ pool, execution, autoPoll: false }));
    await automationFiber;
    return context.automation;
  };
  try {
    if (once) {
      const worker = await composeExecutionWorker({
        config,
        mountAutomation,
        onObservation,
        ...(trustedLocal ? { trustedLocal: true } : {})
      });
      try {
        const dispatched = await worker.runOnce();
        console.log(JSON.stringify({ dispatched }));
      } finally {
        await worker.close();
      }
      return;
    }
    const code = await runExecutionWorker({
      config,
      mountAutomation,
      onObservation,
      ...(trustedLocal ? { trustedLocal: true } : {})
    });
    if (code !== 0) process.exitCode = code;
  } finally {
    if (automationFiber) await (automationFiber as Fiber).dispose();
  }
}
