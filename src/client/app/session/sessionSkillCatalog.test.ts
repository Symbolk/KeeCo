import { beforeEach, expect, it, vi } from 'vitest';
import {
  loadInstalledSessionAgents,
  loadSessionSkillCatalog,
  resolveSessionSkillSelections
} from './sessionSkillCatalog';

const api = vi.hoisted(() => ({
  standard: vi.fn(),
  installations: vi.fn(),
  installation: vi.fn(),
  detail: vi.fn(),
  sessionSelection: vi.fn()
}));
vi.mock('../../shared/api/client', () => ({ apiGet: api.standard }));
vi.mock('../../shared/api/pluginResources', () => ({ pluginResourcesApi: api }));
const installationId = '019f0000-0000-7000-8000-000000000003';
const pin = {
  skillId: '019f0000-0000-7000-8000-000000000001',
  revisionId: '019f0000-0000-7000-8000-000000000002',
  storeInstallationId: installationId
};
beforeEach(() => {
  vi.resetAllMocks();
  api.standard.mockResolvedValue({ data: [] });
  api.installations.mockResolvedValue([
    {
      id: installationId,
      itemId: 'different-catalog-item',
      desiredState: 'enabled',
      realizationState: 'ready',
      admissionOpen: true,
      owner: { kind: 'personal' }
    },
    { id: 'disabled', desiredState: 'disabled', realizationState: 'disabled', admissionOpen: false }
  ]);
  api.installation.mockResolvedValue({ actions: { useInSessionAvailable: true } });
  api.detail.mockResolvedValue({
    item: { id: 'different-catalog-item', kind: 'skill', name: '材料摘要', summary: '摘要' }
  });
  api.sessionSelection.mockResolvedValue({ skills: [pin] });
});

it('uses store-issued skill and revision pins instead of catalog item identity', async () => {
  expect((await loadSessionSkillCatalog()).skills).toEqual([
    expect.objectContaining({
      id: pin.skillId,
      latestRevisionId: pin.revisionId,
      storeInstallationId: installationId,
      name: '材料摘要'
    })
  ]);
  expect(api.installation).toHaveBeenCalledTimes(1);
  expect(api.sessionSelection).toHaveBeenCalledWith(installationId, { maxSkills: 8 });
});

it('does not resolve an installation whose host cannot use it in a session', async () => {
  api.installation.mockResolvedValue({ actions: { useInSessionAvailable: false } });
  expect((await loadSessionSkillCatalog()).skills).toEqual([]);
  expect(api.sessionSelection).not.toHaveBeenCalled();
});

it('does not turn a failed installation read into an empty catalog', async () => {
  api.installation.mockRejectedValue(new Error('offline'));
  await expect(loadSessionSkillCatalog()).resolves.toEqual({
    skills: [],
    unavailable: 'published'
  });
});

it.each([
  { skills: [{ skillId: pin.skillId, revisionId: pin.revisionId }] },
  { skills: [{ ...pin, storeInstallationId: '019f0000-0000-7000-8000-000000000099' }] },
  { skills: [pin, pin] }
])('refuses incomplete or substituted installation selections: %j', async (result) => {
  api.sessionSelection.mockResolvedValue(result);
  await expect(resolveSessionSkillSelections(installationId)).rejects.toThrow();
});

it('negotiates capacity and keeps the complete installed composition in one catalog choice', async () => {
  const second = { ...pin, skillId: '019f0000-0000-7000-8000-000000000004' };
  api.sessionSelection.mockResolvedValue({ skills: [pin, second] });
  const { skills: entries } = await loadSessionSkillCatalog();
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ selections: [pin, second], name: '材料摘要' });
  expect(api.installation).toHaveBeenCalledWith(installationId, undefined, { maxSkills: 8 });
  expect(api.sessionSelection).toHaveBeenCalledWith(installationId, { maxSkills: 8 });
});

it('rejects a foreign installation in any member instead of retaining the first valid pin', async () => {
  api.sessionSelection.mockResolvedValue({
    skills: [
      pin,
      {
        ...pin,
        skillId: '019f0000-0000-7000-8000-000000000004',
        storeInstallationId: '019f0000-0000-7000-8000-000000000005'
      }
    ]
  });
  await expect(loadSessionSkillCatalog()).resolves.toEqual({
    skills: [],
    unavailable: 'published'
  });
});

it('includes published plugin skill revisions and excludes package-only components', async () => {
  api.installations.mockRejectedValue(new Error('store unavailable'));
  const row = {
    name: 'Report',
    description: 'Create reports',
    availability: 'published',
    skillId: pin.skillId,
    revisionId: pin.revisionId,
    publicationDigest: 'a'.repeat(64)
  };
  api.standard.mockResolvedValue({ data: [row, { ...row, availability: 'package-only' }] });
  expect((await loadSessionSkillCatalog()).skills).toEqual([
    expect.objectContaining({ id: pin.skillId, latestRevisionId: pin.revisionId, name: 'Report' })
  ]);
});

it('keeps verified installed skills available when the plugin directory fails, and reports a full outage', async () => {
  api.standard.mockRejectedValue(new Error('plugin directory offline'));
  expect(await loadSessionSkillCatalog()).toMatchObject({
    skills: [{ id: pin.skillId, storeInstallationId: installationId }],
    unavailable: 'standard'
  });
  api.installations.mockRejectedValue(new Error('store offline'));
  await expect(loadSessionSkillCatalog()).rejects.toThrow('plugin directory offline');
});

it('keeps the original fixed Agent installation and revision for Session selection, and rejects mismatched authority', async () => {
  api.installation.mockResolvedValue({
    actions: { useInSessionAvailable: true },
    resource: {
      item: { id: 'different-catalog-item', kind: 'agent', name: '报告助手', summary: '摘要' },
      version: { label: '1.0' }
    }
  });
  const agent = {
    agentId: pin.skillId,
    agentInstallationId: installationId,
    agentInstallationRevisionId: pin.revisionId,
    skills: []
  };
  api.sessionSelection.mockResolvedValue(agent);
  const signal = new AbortController().signal;
  expect(await loadInstalledSessionAgents(signal)).toMatchObject([
    {
      id: pin.skillId,
      name: '报告助手',
      installationId,
      installationRevisionId: pin.revisionId,
      badge: '1.0'
    }
  ]);
  expect(api.installations).toHaveBeenCalledWith(signal, 'agent');
  expect(api.detail).not.toHaveBeenCalled();
  api.sessionSelection.mockResolvedValue({ ...agent, agentInstallationId: pin.revisionId });
  await expect(loadInstalledSessionAgents(signal)).rejects.toThrow('安装已变化');
});
