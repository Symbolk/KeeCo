import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

// A standalone in-process kernel benchmark: no database, model, server, or business data.
// Pass an alternate compiled index.js to compare an isolated source baseline.
const modulePath = resolve(process.argv[2] ?? 'packages/cordis/dist/index.js');
const { Context, Service } = await import(pathToFileURL(modulePath).href);
const samples = [];
async function measure(name, iterations, run) {
  const elapsed = [];
  await run(Math.min(iterations, 100));
  for (let sample = 0; sample < 5; sample++) {
    globalThis.gc?.();
    const start = performance.now();
    await run(iterations);
    elapsed.push(((performance.now() - start) * 1e6) / iterations);
  }
  elapsed.sort((a, b) => a - b);
  samples.push({ name, iterations, medianNanoseconds: elapsed[2], samplesNanoseconds: elapsed });
}

const root = new Context();
class Value extends Service {
  constructor(ctx) {
    super(ctx, 'benchValue');
  }
  read() {
    return 1;
  }
}
let consumer;
let provider;
try {
  provider = root.plugin(Value);
  await provider;
  const fiber = root.plugin({
    inject: ['benchValue'],
    apply(ctx) {
      consumer = ctx;
    }
  });
  await fiber;
  await measure('service-read-child', 20000, (count) => {
    for (let i = 0; i < count; i++) void consumer.benchValue;
  });
  await measure('service-method-child', 10000, (count) => {
    for (let i = 0; i < count; i++) consumer.benchValue.read();
  });
  await measure('emit-empty', 20000, (count) => {
    for (let i = 0; i < count; i++) consumer.emit('bench/empty');
  });
  for (let i = 0; i < 10; i++) consumer.on('bench/event', () => {});
  await measure('emit-ten-listeners', 10000, (count) => {
    for (let i = 0; i < count; i++) consumer.emit('bench/event', i);
  });
  await measure('logger-info-ring-full', 2000, (count) => {
    for (let i = 0; i < count; i++) consumer.logger.info('message %d', i);
  });
  await measure('synchronous-effect-create-release', 1000, async (count) => {
    for (let i = 0; i < count; i++) {
      const child = root.plugin((ctx) => {
        ctx.effect(() => () => {});
      });
      await child;
      await child.dispose();
    }
  });
  await measure('provider-restart-small-root', 100, async (count) => {
    for (let i = 0; i < count; i++) await provider.restart();
  });
  const unrelated = [];
  for (let i = 0; i < 200; i++) {
    const name = `benchOther${i}`;
    const owner = root.plugin((ctx) => {
      ctx.provide(name, i);
    });
    await owner;
    const borrower = root.plugin({ inject: [name], apply() {} });
    await borrower;
    unrelated.push(owner, borrower);
  }
  await measure('provider-restart-200-unrelated-pairs', 100, async (count) => {
    for (let i = 0; i < count; i++) await provider.restart();
  });
} finally {
  await root.fiber.dispose();
}
console.log(JSON.stringify({ node: process.version, modulePath, samples }, null, 2));
