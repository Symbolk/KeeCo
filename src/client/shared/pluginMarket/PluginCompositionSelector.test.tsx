import { App as AntApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ApiError } from '../api/errors';
import type {
  PluginCatalogItem,
  PluginPolicyRevision,
  PluginSelectionDetail,
  PluginSelectionPreview
} from '../api/pluginMarket';

const api = vi.hoisted(() => ({
  getPolicy: vi.fn(),
  listOffers: vi.fn(),
  getSelection: vi.fn(),
  previewSelection: vi.fn(),
  publishSelection: vi.fn(),
  previewComposition: vi.fn()
}));

vi.mock('../api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api')>();
  return { ...original, pluginMarketApi: api };
});

import { PluginCompositionSelector } from './PluginCompositionSelector';

const digest = 'sha256:' + 'a'.repeat(64);
const policy: PluginPolicyRevision = {
  schemaVersion: 'plugin-market/v1',
  ref: { policyId: 'policy-1', revisionId: 'revision-1', digest },
  consumerKind: 'workflow',
  slots: [
    {
      slotId: 'model',
      contract: 'harness.model.v1',
      assemblyClass: 'structural',
      minSelections: 1,
      maxSelections: 1,
      defaults: [{ offerId: 'model-default', revisionId: 'revision-1', digest }],
      runtimeAttachable: false
    },
    {
      slotId: 'tools',
      contract: 'harness.tool.v1',
      assemblyClass: 'execution_extension',
      minSelections: 0,
      maxSelections: 2,
      defaults: [],
      runtimeAttachable: true
    }
  ],
  conflictRules: [],
  dependencyRules: []
};
const catalog: PluginCatalogItem[] = [
  item('model-default', 'harness.model.v1', 'structural'),
  item('model-custom', 'harness.model.v1', 'structural'),
  item('tool-a', 'harness.tool.v1', 'execution_extension'),
  item('tool-b', 'harness.tool.v1', 'execution_extension')
];
const selection: PluginSelectionDetail = {
  selection: {
    schemaVersion: 'plugin-market/v1',
    ref: { selectionId: 'selection-1', revisionId: 'revision-1', digest },
    subject: { kind: 'workflow', id: 'workflow-1' },
    policy: policy.ref,
    sourceSnapshot: { revisionId: 'snapshot-1', digest },
    slots: [
      {
        slotId: 'model',
        mode: 'inherit',
        selections: [resolved('model-default', 'default')]
      },
      { slotId: 'tools', mode: 'explicit', selections: [resolved('tool-a', 'explicit')] }
    ]
  },
  binding: {
    selection: { selectionId: 'selection-1', revisionId: 'revision-1', digest },
    generation: 2,
    updatedAt: '2026-08-26T00:00:00Z'
  }
};

describe('PluginCompositionSelector', () => {
  beforeEach(() => {
    api.getPolicy.mockResolvedValue(policy);
    api.listOffers.mockResolvedValue({ items: catalog, nextCursor: '' });
    api.getSelection.mockResolvedValue(selection);
    api.previewSelection.mockImplementation(async (request) => preview(request.slots));
    api.publishSelection.mockResolvedValue({
      selection: selection.selection.ref,
      policy: policy.ref,
      sourceSnapshot: selection.selection.sourceSnapshot,
      binding: selection.binding,
      createdRevision: true,
      replay: false,
      currentlyBound: true
    });
    api.previewComposition.mockResolvedValue({
      selection: selection.selection.ref,
      policy: policy.ref,
      sourceSnapshot: selection.selection.sourceSnapshot,
      compositionDigest: digest,
      runtime: {
        state: 'not_prepared',
        publicationId: null,
        reason: 'No verified executable composition has been prepared for this selection.'
      }
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('uses radio semantics for max=1, checkbox semantics for max>1, and preserves explicit drafts', async () => {
    renderSelector();
    await screen.findByText('装配插件');

    fireEvent.click(screen.getAllByRole('radio', { name: '换一个插件' })[0]);
    expect(screen.getByRole('radio', { name: /model-custom/ })).toBeTruthy();

    const toolA = screen.getByRole('checkbox', { name: /tool-a/ }) as HTMLInputElement;
    expect(toolA.checked).toBe(true);
    fireEvent.click(screen.getAllByRole('radio', { name: '不装这个' })[0]);
    fireEvent.click(screen.getAllByRole('radio', { name: '换一个插件' })[1]);
    expect((screen.getByRole('checkbox', { name: /tool-a/ }) as HTMLInputElement).checked).toBe(
      true
    );
  });

  it('keeps user intent on a 409 and offers an explicit reload instead of overwriting', async () => {
    api.publishSelection.mockRejectedValue(
      new ApiError(409, 'state changed', { code: 'plugin_market_conflict' })
    );
    renderSelector();
    await screen.findByText('装配插件');
    await waitFor(() => expect(screen.getByText('组合检查通过')).toBeTruthy(), {
      timeout: 1500
    });
    fireEvent.click(screen.getByRole('button', { name: '检查并保存装配' }));
    expect(await screen.findByText('组合已被其他编辑者更新')).toBeTruthy();
    expect(screen.getByRole('button', { name: '重新载入' })).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: /tool-a/ }) as HTMLInputElement).checked).toBe(
      true
    );
  });

  it('shows saved selection without claiming an executable plan exists', async () => {
    renderSelector();
    await screen.findByText('装配插件');
    await waitFor(() => expect(screen.getByText('组合检查通过')).toBeTruthy(), {
      timeout: 1500
    });
    fireEvent.click(screen.getByRole('button', { name: '检查并保存装配' }));
    expect(await screen.findByText('装配已保存，运行方案待生成')).toBeTruthy();
    expect(screen.queryByText('运行方案已生成')).toBeNull();
  });

  it('ignores a stale preview response after a newer draft has passed', async () => {
    const stale = deferred<PluginSelectionPreview>();
    const current = deferred<PluginSelectionPreview>();
    api.previewSelection
      .mockImplementationOnce(() => stale.promise)
      .mockImplementationOnce(() => current.promise);
    renderSelector();
    await screen.findByText('装配插件');
    await waitFor(() => expect(api.previewSelection).toHaveBeenCalledTimes(1), { timeout: 1500 });

    fireEvent.click(screen.getByRole('checkbox', { name: /tool-b/ }));
    await waitFor(() => expect(api.previewSelection).toHaveBeenCalledTimes(2), { timeout: 1500 });
    const latestRequest = api.previewSelection.mock.calls[1]?.[0] as {
      slots: Array<{ slotId: string; mode: string }>;
    };
    current.resolve(preview(latestRequest.slots));
    await waitFor(() => expect(screen.getByText('组合检查通过')).toBeTruthy());

    stale.reject(new ApiError(422, 'stale preview failed', { code: 'plugin_market_invalid' }));
    await waitFor(() => expect(screen.queryByText('组合没有通过检查')).toBeNull());
    expect(screen.getByText('组合检查通过')).toBeTruthy();
  });

  it('recovers from an unstable initial load only after an explicit retry', async () => {
    api.getPolicy.mockRejectedValueOnce(new Error('offline'));
    renderSelector();
    expect(await screen.findByText('无法加载插件组合策略')).toBeTruthy();
    expect(screen.queryByText('装配插件')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }));
    expect(await screen.findByText('装配插件')).toBeTruthy();
    expect(api.getPolicy).toHaveBeenCalledTimes(2);
  });

  it('exposes native keyboard controls and a narrow-screen reflow contract', async () => {
    renderSelector();
    await screen.findByText('装配插件');

    expect(screen.getByText('开始前装好')).toBeTruthy();
    expect(screen.getByText('运行时可调整')).toBeTruthy();
    expect(screen.getByText('排队或等待时，可以插入、拔下或替换')).toBeTruthy();

    const modeGroup = screen.getByRole('radiogroup', { name: 'model selection mode' });
    const inherit = screen.getAllByRole('radio', { name: '沿用推荐' })[0] as HTMLInputElement;
    inherit.focus();
    expect(document.activeElement).toBe(inherit);
    expect(modeGroup.contains(inherit)).toBe(true);
    expect(
      screen.getByRole('button', { name: '检查并保存装配' }).getAttribute('tabindex')
    ).not.toBe('-1');

    const css = readFileSync(
      resolve(process.cwd(), 'shared/pluginMarket/pluginMarket.css'),
      'utf8'
    );
    expect(css).toContain('@media (max-width: 640px)');
    expect(css).toMatch(/plugin-composer__footer[\s\S]*flex-direction:\s*column/);
    expect(css).toContain('.plugin-slot:focus-visible');
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function renderSelector() {
  return render(
    <AntApp>
      <PluginCompositionSelector
        tenantId="tenant-a"
        subject={{ kind: 'workflow', id: 'workflow-1' }}
      />
    </AntApp>
  );
}

function item(
  id: string,
  contract: PluginCatalogItem['contract'],
  assemblyClass: PluginCatalogItem['assemblyClass']
): PluginCatalogItem {
  const ref = { offerId: id, revisionId: 'revision-1', digest };
  return {
    display: {
      name: id,
      summary: '',
      providerName: '',
      icon: '',
      abilities: [],
      labels: { contract, category: contract.split('.')[1] ?? '' }
    },
    latestKnown: ref,
    source: contract === 'harness.tool.v1' ? 'plugin' : 'system',
    contract,
    assemblyClass,
    availability: {
      offer: ref,
      status: 'available',
      sourceRevisionId: 'projection-1',
      sourceRevisionDigest: digest,
      observedAt: '2026-08-26T00:00:00Z',
      reasonCode: 'ready',
      observationDigest: digest
    },
    createdAt: '2026-08-26T00:00:00Z'
  };
}

function resolved(id: string, reason: 'default' | 'explicit') {
  const ref = { offerId: id, revisionId: 'revision-1', digest };
  return {
    offer: ref,
    reason,
    availability: {
      offer: ref,
      status: 'available' as const,
      sourceRevisionId: 'projection-1',
      sourceRevisionDigest: digest,
      observedAt: '2026-08-26T00:00:00Z',
      reasonCode: 'ready',
      observationDigest: digest
    }
  };
}

function preview(slots: Array<{ slotId: string; mode: string }>): PluginSelectionPreview {
  return {
    selection: {
      ...selection.selection,
      slots: selection.selection.slots.map((slot) => ({
        ...slot,
        mode: (slots.find((candidate) => candidate.slotId === slot.slotId)?.mode ??
          slot.mode) as typeof slot.mode
      }))
    },
    snapshot: selection.selection.sourceSnapshot
  };
}
