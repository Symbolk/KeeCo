// Run from KeeCo root. Bundles current source; uses no database and removes scratch files.
import { build } from '../../../../node_modules/esbuild/lib/main.js';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
const dir = await mkdtemp(resolve(tmpdir(), 'keeco-cordis-review-'));
const results = {};
try {
  for (const [name, entry, depName, dep] of [
    [
      'keeco',
      resolve('packages/cordis/src/index.ts'),
      '@keeco/cosmokit',
      resolve('packages/cosmokit/src/index.ts')
    ]
  ]) {
    const outfile = `${dir}/${name}.mjs`;
    await build({
      entryPoints: [entry],
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'node',
      alias: { [depName]: dep },
      logLevel: 'silent'
    });
    const { Context } = await import(outfile);
    const out = (results[name] = {});
    {
      const root = new Context();
      const gate = Promise.withResolvers();
      let restarted;
      let finished = false;
      let cleaned = false;
      root.effect(async () => {
        restarted = root.fiber.restart();
        await gate.promise;
        return () => {
          cleaned = true;
        };
      });
      restarted.then(() => {
        finished = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const restartFinishedBeforeSetup = finished;
      gate.resolve();
      await restarted;
      await new Promise((resolve) => setTimeout(resolve, 0));
      out.reentrantRestart = { restartFinishedBeforeSetup, cleanedAfterRestart: cleaned };
      await root.fiber.dispose();
    }
    {
      const root = new Context();
      let cleaned = 0;
      try {
        root.effect(function* () {
          yield () => {
            cleaned++;
          };
          throw new Error('intentional setup failure');
        });
      } catch {}
      out.synchronousSetupFailureRollbackCount = cleaned;
      await root.fiber.dispose();
    }
    {
      const root = new Context();
      let rejection = null;
      root.effect(() => () => {
        try {
          root.effect(() => () => {}, 'late-effect');
        } catch (error) {
          rejection = error.code;
        }
      });
      await root.fiber.restart();
      out.registrationDuringUnload = {
        rejection,
        remainingEffects: root.fiber.getEffects().length
      };
      await root.fiber.dispose();
    }
    {
      const root = new Context();
      const handle = await root.plugin((ctx) => {
        ctx.on('internal/update', (...args) => args.at(-1)());
      });
      const fiber = handle.ctx.fiber;
      out.updateHooks = [
        fiber._hooks['internal/update'].size ?? [...fiber._hooks['internal/update']].length
      ];
      for (let i = 0; i < 3; i++) {
        await fiber.restart();
        out.updateHooks.push([...fiber._hooks['internal/update']].length);
      }
      await root.fiber.dispose();
    }
    {
      const root = new Context();
      const before = Reflect.ownKeys(root.events._hooks).length;
      for (let i = 0; i < 100; i++) await root.on(`temporary-${i}`, () => {})();
      out.retainedEmptyEventKeys = Reflect.ownKeys(root.events._hooks).length - before;
      await root.fiber.dispose();
    }
    {
      const root = new Context();
      let calls = 0;
      root.on('review/waterfall', (next) => {
        next();
        next();
      });
      let error;
      try {
        root.waterfall('review/waterfall', () => {
          calls++;
        });
      } catch (e) {
        error = e.message;
      }
      out.doubleNext = { calls, error: error ?? null };
      await root.fiber.dispose();
    }
    {
      const root = new Context();
      let cleaned = false;
      root.effect(function* () {
        yield () => {
          cleaned = true;
        };
        yield () => {
          throw new Error('intentional cleanup failure');
        };
      });
      await root.fiber.dispose();
      out.earlierNestedCleanupRanAfterLaterThrow = cleaned;
    }
    {
      const root = new Context();
      const gate = Promise.withResolvers();
      root.effect(() => () => gate.promise);
      const disposal = root.fiber.dispose();
      out.disposalWhileCleanupPending = await Promise.race([
        disposal.then(() => 'finished'),
        new Promise((resolve) => setTimeout(() => resolve('still-pending-after-60ms'), 60))
      ]);
      gate.resolve();
      await disposal;
    }
    {
      const root = new Context();
      const gate = Promise.withResolvers();
      const started = Promise.withResolvers();
      const applied = [];
      const handle = root.plugin(
        async (_ctx, config) => {
          applied.push(config.value);
          if (config.value === 1) {
            started.resolve();
            await gate.promise;
          }
        },
        { value: 1 }
      );
      await started.promise;
      const fiber = handle.ctx.fiber;
      const update = fiber.update({ value: 2 });
      gate.resolve();
      await Promise.all([update, fiber.await()]);
      out.updateDuringLoading = { applied, finalConfig: fiber.config };
      await root.fiber.dispose();
    }
    {
      const root = new Context();
      root.on('review/cpu', () => {
        const until = performance.now() + 80;
        while (performance.now() < until) {}
      });
      const start = performance.now();
      const timer = new Promise((resolve) =>
        setTimeout(() => resolve(Math.round(performance.now() - start)), 0)
      );
      await root.parallel('review/cpu');
      out.zeroDelayTimerBlockedMs = await timer;
      await root.fiber.dispose();
    }
  }
  await writeFile(
    new URL('./core-results.json', import.meta.url),
    JSON.stringify({ node: process.version, results }, null, 2) + '\n'
  );
  console.log(JSON.stringify({ node: process.version, results }, null, 2));
} finally {
  await rm(dir, { recursive: true, force: true });
}
