import { isDeepStrictEqual } from 'node:util';
import type { PersonalSkillOwner } from '@keeco/skills';
import { dataMethods, type DataInvocation, type DataMethodTool } from '@keeco/plugins/builtin/data';

/** Match the exact JSON that entered the original tool receipt. Skill dates are
 * serialized on that boundary; comparing live Date objects to strings is invalid. */
export async function validateDataMethodResult(
  owner: PersonalSkillOwner<DataInvocation>,
  invocation: DataInvocation,
  tool: DataMethodTool,
  args: Record<string, unknown>,
  original: unknown
): Promise<void> {
  invocation.signal.throwIfAborted();
  const expected: unknown = JSON.parse(JSON.stringify(original));
  const current = await dataMethods(owner, invocation, tool, args);
  invocation.signal.throwIfAborted();
  if (!isDeepStrictEqual(JSON.parse(JSON.stringify(current)), expected))
    throw new Error('data_method_source_changed');
}
