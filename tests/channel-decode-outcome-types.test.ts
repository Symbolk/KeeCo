import { expectTypeOf, it } from 'vitest';
import type { ChannelDecodeOutcome, InboundMessage } from '@keeco/channels';

it('requires one provider callback outcome', () => {
  expectTypeOf<{ challenge: string }>().toMatchTypeOf<ChannelDecodeOutcome>();
  expectTypeOf<{ message: InboundMessage }>().toMatchTypeOf<ChannelDecodeOutcome>();
  expectTypeOf<{ challenge: string; ignored: string }>().not.toMatchTypeOf<ChannelDecodeOutcome>();
  expectTypeOf<Record<string, never>>().not.toMatchTypeOf<ChannelDecodeOutcome>();
});
