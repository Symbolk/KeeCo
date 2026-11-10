import { z } from 'zod';
import type { MemoryCommands, ResourceMemoryRequest } from '@keeco/memory';
import type { PersonalSkillOwner } from '@keeco/skills';
import { versionRefSchema, type DataInvocation } from './contracts.js';
import type { UnifiedDataStore } from './store.js';
const storeInput = z.discriminatedUnion('surface', [
  z.strictObject({
    surface: z.enum(['document', 'table', 'graph']),
    source: versionRefSchema,
    expectedGeneration: z.string().nullable()
  }),
  z.strictObject({
    surface: z.literal('memory'),
    text: z.string().max(65536),
    forget: z.boolean(),
    commandId: z.string().min(1).max(200)
  }),
  z.strictObject({
    surface: z.literal('skill'),
    name: z.string().min(1).max(200),
    instruction: z.string().min(1).max(65536)
  })
]);
/** One store intent, five actual owners/surfaces. No private shadow skills or memories. */
export class DataOwners {
  constructor(
    private readonly data: UnifiedDataStore,
    private readonly memory: MemoryCommands,
    private readonly skills: PersonalSkillOwner<DataInvocation>,
    private readonly memoryRequest: (inv: DataInvocation) => Promise<ResourceMemoryRequest>
  ) {}
  async store(inv: DataInvocation, input: unknown) {
    const value = storeInput.parse(input);
    await this.data.authority.authorize(inv, 'store');
    inv.signal.throwIfAborted();
    switch (value.surface) {
      case 'memory':
        return {
          surface: value.surface,
          receipt: await this.memory.command(
            await this.memoryRequest(inv),
            { scope: 'personal', text: value.text, forget: value.forget },
            value.commandId
          )
        };
      case 'skill':
        return {
          surface: value.surface,
          skill: await this.skills.create(inv, { name: value.name, instruction: value.instruction })
        };
      default:
        return {
          surface: value.surface,
          receipt: await this.data.store(inv, value.source, value.surface, value.expectedGeneration)
        };
    }
  }
}
