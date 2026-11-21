import { expect, it } from 'vitest';
import {
  readSkillLaunchNavigationState,
  readSkillLaunchSelectionsState
} from './skillLaunchNavigation';

const skill = {
  skillId: '019f0000-0000-7000-8000-000000000001',
  revisionId: '019f0000-0000-7000-8000-000000000002',
  storeInstallationId: '019f0000-0000-7000-8000-000000000003',
  name: '材料摘要'
};

it('retains the complete store-issued selection in navigation', () => {
  expect(readSkillLaunchNavigationState({ launchSkill: skill })).toEqual(skill);
});

it.each([undefined, '', 'invented-installation'])(
  'refuses navigation without a valid installation pin: %s',
  (storeInstallationId) => {
    expect(
      readSkillLaunchNavigationState({ launchSkill: { ...skill, storeInstallationId } })
    ).toBeUndefined();
  }
);

it('preserves every composition pin and refuses partial, duplicate or cross-installation handoffs', () => {
  const second = { ...skill, skillId: '019f0000-0000-7000-8000-000000000004' };
  expect(readSkillLaunchSelectionsState({ launchSkills: [skill, second] })).toEqual([
    skill,
    second
  ]);
  expect(readSkillLaunchSelectionsState({ launchSkill: skill })).toEqual([skill]);
  for (const launchSkills of [
    [],
    [skill, skill],
    [skill, { ...second, revisionId: '' }],
    [skill, { ...second, storeInstallationId: second.skillId }],
    Array(9).fill(skill)
  ]) {
    expect(readSkillLaunchSelectionsState({ launchSkills, launchSkill: skill })).toBeUndefined();
  }
});

it('accepts a native skill revision without converting it into a store installation', () => {
  const native = { skillId: skill.skillId, revisionId: skill.revisionId, name: skill.name };
  expect(readSkillLaunchSelectionsState({ launchInstalledSkill: native })).toEqual([native]);
  expect(readSkillLaunchSelectionsState({ launchInstalledSkill: skill })).toBeUndefined();
  expect(
    readSkillLaunchSelectionsState({ launchInstalledSkill: { ...native, revisionId: 'invalid' } })
  ).toBeUndefined();
});
