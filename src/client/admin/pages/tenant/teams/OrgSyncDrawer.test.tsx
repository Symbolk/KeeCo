// @vitest-environment jsdom

import { App } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrgSyncDrawer } from './OrgSyncDrawer';

const orgState = vi.hoisted(() => ({
  previewArgs: [] as Array<Record<string, unknown>>,
  applyArgs: [] as Array<Record<string, unknown>>,
  importArgs: [] as Array<Record<string, unknown>>,
  templateDownloads: 0
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key })
}));

vi.mock('@keeco/shared/auth', () => ({
  useCan: () => true
}));

vi.mock('@keeco/shared/api', () => ({
  apiOrgValidationIssues: () => [],
  localizedApiErrorMessage: (_error: unknown, _t: unknown, fallback: string) => fallback,
  identityGovernanceApi: {
    downloadOrgImportTemplate: async () => {
      orgState.templateDownloads += 1;
    }
  }
}));

vi.mock('@keeco/shared/hooks', () => ({
  useEnterpriseAuthSettings: () => ({
    isLoading: false,
    error: null,
    data: [{ provider: 'feishu', enabled: true, corpId: 'cli_a1b2c3' }]
  }),
  useTeams: () => ({
    isLoading: false,
    error: null,
    data: [
      { id: 'team-root', name: '总部', status: 'active', memberCount: 3 },
      {
        id: 'team-dev',
        name: '研发组',
        status: 'active',
        memberCount: 2,
        parentTeamId: 'team-root'
      }
    ]
  }),
  usePreviewOrgSync: () => ({
    isPending: false,
    mutateAsync: async (args: Record<string, unknown>) => {
      orgState.previewArgs.push(args);
      return { mode: 'dry_run', snapshotDigest: 'sha256:preview', summary: {} };
    }
  }),
  useApplyOrgSync: () => ({
    isPending: false,
    mutateAsync: async (args: Record<string, unknown>) => {
      orgState.applyArgs.push(args);
      return { mode: 'apply', summary: {} };
    }
  }),
  useImportOrgWorkbook: () => ({
    isPending: false,
    mutateAsync: async (args: Record<string, unknown>) => {
      orgState.importArgs.push(args);
      return { mode: 'apply', summary: {} };
    }
  })
}));

vi.mock('@keeco/components/basic', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/components/basic')>()),
  FormActions: (props: { children: React.ReactNode }) => <div>{props.children}</div>,
  useResponsiveDrawerWidth: () => 480
}));

afterEach(() => {
  cleanup();
  orgState.previewArgs = [];
  orgState.applyArgs = [];
  orgState.importArgs = [];
  orgState.templateDownloads = 0;
});

describe('OrgSyncDrawer target team', () => {
  it('defaults the sync target to the tenant root and passes it through preview', () => {
    renderDrawer();
    expect(screen.getByText('settings.enterprise.orgTargetLabel')).toBeTruthy();

    fireEvent.click(screen.getByText('settings.enterprise.orgPreview'));

    expect(orgState.previewArgs).toEqual([
      { provider: 'feishu', strategy: 'merge', targetTeamId: '' }
    ]);
  });

  it('anchors preview and apply under the selected team', async () => {
    renderDrawer();

    await chooseTargetTeam('研发组');
    fireEvent.click(screen.getByText('settings.enterprise.orgPreview'));
    // 预览成功后才会解锁执行按钮。
    await screen.findByText('settings.enterprise.orgPreviewReady');
    expect(orgState.previewArgs.at(-1)).toMatchObject({ targetTeamId: 'team-dev' });

    fireEvent.click(screen.getByText('settings.enterprise.orgApply'));
    await waitFor(() =>
      expect(orgState.applyArgs.at(-1)).toMatchObject({
        provider: 'feishu',
        targetTeamId: 'team-dev'
      })
    );
  });

  it('offers the import template download inside the Excel drop area', async () => {
    renderDrawer();

    fireEvent.click(screen.getByText('settings.enterprise.orgSourceExcel'));
    await screen.findByText('settings.enterprise.orgExcelDrop');

    fireEvent.click(screen.getByText('settings.enterprise.orgExcelTemplate'));
    await waitFor(() => expect(orgState.templateDownloads).toBe(1));
  });
});

function renderDrawer() {
  return render(
    <App>
      <OrgSyncDrawer open onClose={() => undefined} onApplied={() => undefined} />
    </App>
  );
}

async function chooseTargetTeam(name: string) {
  const selected = screen.getAllByText('settings.enterprise.orgTargetRoot')[0];
  const select = selected.closest('.ant-select');
  if (!select) throw new Error('tree select not found');
  fireEvent.mouseDown(select);
  fireEvent.click(await screen.findByText(name));
}
