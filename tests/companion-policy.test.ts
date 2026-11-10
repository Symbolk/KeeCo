import { expect, it } from 'vitest';
import { companionBindingAllowed, defaultCompanionSettings } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';

it('checks local ownership independently of cloud accounts and accepts only a verified legacy mapping', () => {
  const ownerId = newEntityId(),
    accountId = newEntityId();
  const binding = { tools: [{ capability: 'agent.plan' }] };
  const facts = {
    owner_id: ownerId,
    revision: 3,
    settings: JSON.stringify({ ...defaultCompanionSettings(), enabled: true }),
    authority_ceiling: { companionPolicy: { ownerId, revision: 3 } }
  };
  expect(companionBindingAllowed(binding, facts)).toBe(true);
  expect(companionBindingAllowed(binding, { ...facts, owner_id: newEntityId() })).toBe(false);
  const historical = {
    ...facts,
    authority_ceiling: { companionPolicy: { accountId, revision: 3 } }
  };
  expect(companionBindingAllowed(binding, historical)).toBe(false);
  expect(companionBindingAllowed(binding, { ...historical, legacy_owner_id: ownerId })).toBe(true);
  expect(companionBindingAllowed(binding, { ...historical, legacy_owner_id: newEntityId() })).toBe(
    false
  );
  expect(
    companionBindingAllowed(binding, {
      ...facts,
      authority_ceiling: { companionPolicy: { accountId, ownerId, revision: 3 } }
    })
  ).toBe(false);
  expect(
    companionBindingAllowed(binding, { ...facts, owner_id: undefined, account_id: ownerId })
  ).toBe(false);
});

it('both ledgers use the same versioned task ceiling, with legacy chat remaining narrow', () => {
  const accountId = newEntityId();
  const binding = { tools: [{ capability: 'agent.plan' }, { capability: 'agent.finish' }] };
  const settings = { ...defaultCompanionSettings(), enabled: true };
  const facts = {
    authority_ceiling: { companionPolicy: { accountId, revision: 3 } },
    account_id: accountId,
    revision: 3,
    settings: JSON.stringify(settings)
  };
  expect(companionBindingAllowed(binding, facts)).toBe(true);
  for (const changed of [
    { ...facts, revision: 4 },
    { ...facts, account_id: newEntityId() },
    { ...facts, settings: JSON.stringify({ ...settings, enabled: false }) },
    { ...facts, settings: 'broken' },
    { ...facts, authority_ceiling: {} }
  ])
    expect(companionBindingAllowed(binding, changed)).toBe(false);
  expect(
    companionBindingAllowed({ ...binding, tools: [{ capability: 'project.process.run' }] }, facts)
  ).toBe(false);
  expect(companionBindingAllowed({ ...binding, agent: {} }, facts)).toBe(false);
  expect(companionBindingAllowed({ tools: [{ capability: 'memory.read' }] }, undefined)).toBe(true);
  expect(companionBindingAllowed(binding, undefined)).toBe(false);
});

it('delegated tools narrow account execution without widening legacy or stale runs', () => {
  const accountId = newEntityId();
  const settings = {
    ...defaultCompanionSettings(),
    enabled: true,
    delegatedTools: ['project.create']
  };
  const facts = {
    authority_ceiling: { companionPolicy: { accountId, revision: 1 } },
    account_id: accountId,
    revision: 1,
    settings: JSON.stringify(settings)
  };
  const binding = { tools: [{ capability: 'project.create' }] };
  expect(companionBindingAllowed(binding, facts)).toBe(true);
  expect(
    companionBindingAllowed(binding, {
      ...facts,
      settings: JSON.stringify({ ...settings, delegatedTools: [] })
    })
  ).toBe(false);
  expect(companionBindingAllowed(binding, { ...facts, authority_ceiling: {} })).toBe(false);
  expect(companionBindingAllowed({ tools: [{ capability: 'session.delegate' }] }, facts)).toBe(
    false
  );
  expect(
    companionBindingAllowed(binding, {
      ...facts,
      settings: JSON.stringify({ ...settings, delegatedTools: ['external.codex.run'] })
    })
  ).toBe(false);
});
