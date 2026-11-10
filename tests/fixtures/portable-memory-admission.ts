import { PortableCallGate } from '@keeco/memory/portable';
import { createPortableRuntimeAsyncContext } from '@keeco/harness/platform-portable';

export async function exercise() {
  const gate = new PortableCallGate(createPortableRuntimeAsyncContext<PortableCallGate>());
  let release!: () => void;
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let nested = false;
  const first = gate.run(
    () => new Error('closed'),
    async () => {
      await Promise.resolve();
      entered();
      await paused;
      await gate.run(
        () => new Error('nested incorrectly denied'),
        async () => {
          await Promise.resolve();
          nested = true;
        }
      );
    }
  );
  await started;
  gate.close();
  const refused = await gate
    .run(
      () => new Error('closed'),
      async () => false
    )
    .then(
      () => false,
      (error) => error.message === 'closed'
    );
  let drained = false;
  const draining = gate.drain().then(() => {
    drained = true;
  });
  await Promise.resolve();
  const drainedWhileActive = drained;
  release();
  await first;
  await draining;
  return { nested, refused, drainedWhileActive, drained };
}
