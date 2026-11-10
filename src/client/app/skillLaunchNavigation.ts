import { appStoreSessionSelectionSchema } from '@keeco/contracts';

/**
 * App Store navigation carries the installed skill, revision and installation
 * into the shared Session draft. Admission verifies the complete binding;
 * navigation itself never creates a Session or grants execution.
 */
export interface SkillLaunchSelection {
  skillId: string;
  revisionId: string;
  storeInstallationId: string;
  storeInstallationRevisionId?: string;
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

export function readSkillLaunchNavigationState(state: unknown): SkillLaunchSelection | undefined {
  if (!isRecord(state) || !isRecord(state.launchSkill)) return undefined;
  const skillId = stringValue(state.launchSkill.skillId);
  const revisionId = stringValue(state.launchSkill.revisionId);
  const name = stringValue(state.launchSkill.name);
  const storeInstallationId = stringValue(state.launchSkill.storeInstallationId);
  const selection = appStoreSessionSelectionSchema.safeParse({
    skills: [
      {
        skillId,
        revisionId,
        storeInstallationId,
        ...(state.launchSkill.storeInstallationRevisionId !== undefined
          ? { storeInstallationRevisionId: state.launchSkill.storeInstallationRevisionId }
          : {})
      }
    ]
  });
  if (!selection.success || !name) return undefined;
  return { ...selection.data.skills[0]!, name };
}

/** A composition is handed off whole; invalid members never become a partial selection. */
export function readSkillLaunchSelectionsState(state: unknown): SkillLaunchSelection[] | undefined {
  if (!isRecord(state)) return undefined;
  if (!('launchSkills' in state)) {
    const single = readSkillLaunchNavigationState(state);
    return single ? [single] : undefined;
  }
  if (!Array.isArray(state.launchSkills)) return undefined;
  const selections = state.launchSkills.map((launchSkill: unknown) =>
    readSkillLaunchNavigationState({ launchSkill })
  );
  if (selections.some((selection) => !selection)) return undefined;
  const skills = selections as SkillLaunchSelection[];
  const parsed = appStoreSessionSelectionSchema.safeParse({
    skills: skills.map(
      ({ skillId, revisionId, storeInstallationId, storeInstallationRevisionId }) => ({
        skillId,
        revisionId,
        storeInstallationId,
        ...(storeInstallationRevisionId ? { storeInstallationRevisionId } : {})
      })
    )
  });
  if (!parsed.success || new Set(skills.map((skill) => skill.storeInstallationId)).size !== 1)
    return undefined;
  return skills;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
