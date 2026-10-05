/**
 * Skill Hub「使用」navigation state — carries an installed skill reference
 * from the hub page into a Session composer. The pair is (skillId,
 * revisionId) of the locally installed revision: the server re-verifies it at
 * admission, so navigation never grants execution by itself.
 */
export interface SkillLaunchSelection {
  skillId: string;
  revisionId: string;
  name: string;
}

export interface SkillLaunchNavigationState {
  launchSkill: SkillLaunchSelection;
}

export function skillLaunchNavigationState(
  skill: SkillLaunchSelection
): SkillLaunchNavigationState {
  return { launchSkill: skill };
}

export function readSkillLaunchNavigationState(
  state: unknown
): SkillLaunchSelection | undefined {
  if (!isRecord(state) || !isRecord(state.launchSkill)) return undefined;
  const skillId = stringValue(state.launchSkill.skillId);
  const revisionId = stringValue(state.launchSkill.revisionId);
  const name = stringValue(state.launchSkill.name);
  if (!skillId || !revisionId || !name) return undefined;
  return { skillId, revisionId, name };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
