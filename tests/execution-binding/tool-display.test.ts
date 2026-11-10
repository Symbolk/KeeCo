import { expect, it } from 'vitest';
import { bindingOf, echoCapability, makeAuthority, submit } from './fixtures.js';

it('seals author-declared tool display independently of later registry changes', async () => {
  const fixture = makeAuthority();
  const display = { provider: 'Skill Creator', operation: 'create' };
  fixture.target.register({ ...echoCapability, display });
  const binding = bindingOf(
    await submit(fixture, {
      submission: {
        idempotencyKey: 'tool-display-binding',
        prompt: 'save draft',
        tools: ['test.echo']
      }
    })
  );
  display.provider = 'Changed Provider';
  expect(binding.tools[0]).toMatchObject({
    capability: 'test.echo',
    display: { provider: 'Skill Creator', operation: 'create' }
  });
});
