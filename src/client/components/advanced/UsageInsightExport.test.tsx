import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { UsageInsightExportButton } from './UsageInsightExport';

vi.mock('html-to-image', () => ({
  toPng: vi.fn(async () => 'data:image/png;base64,AAAA')
}));

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const baseProps = {
  subject: { scope: 'self' as const, type: 'user' as const, name: '张小明' },
  period: 'month' as const,
  anchorDate: new Date(2026, 6, 1),
  summary: {
    requestCount: 5,
    promptTokens: 1200,
    completionTokens: 1800,
    totalTokens: 3000,
    cachedTokens: 120,
    implicitCacheHitTokens: 90,
    explicitCacheReadTokens: 20,
    explicitCacheCreateTokens: 10,
    costCents: 300,
    successCount: 4,
    failureCount: 1
  },
  trend: [
    {
      bucket: '2026-07-01',
      requestCount: 5,
      promptTokens: 1200,
      completionTokens: 1800,
      totalTokens: 3000,
      cachedTokens: 120,
      implicitCacheHitTokens: 90,
      explicitCacheReadTokens: 20,
      explicitCacheCreateTokens: 10,
      costCents: 300,
      successCount: 4,
      failureCount: 1
    }
  ]
};

function renderExport(props: Record<string, unknown> = {}) {
  const router = createMemoryRouter(
    [
      {
        path: '/',
        element: createElement(UsageInsightExportButton, { ...baseProps, ...props })
      }
    ],
    { initialEntries: ['/'] }
  );
  return render(createElement(RouterProvider, { router }));
}

async function openExportMenu(formatLabel: string) {
  fireEvent.click(screen.getByRole('button', { name: '导出用量洞察' }));
  fireEvent.click(await screen.findByText(formatLabel));
}

describe('UsageInsightExportButton', () => {
  it('opens config modal with on-demand hint and png preview action', async () => {
    renderExport();
    await openExportMenu('导出 PNG');

    expect(await screen.findByText('将使用当前已加载的数据生成文件。')).toBeTruthy();
    expect(screen.getByText(/PNG 会先生成预览/)).toBeTruthy();
    expect(screen.getByText(/与当前洞察一致/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '生成预览' })).toBeTruthy();
  });

  it('warns about on-demand fetch when insight is still loading', async () => {
    renderExport({ insightLoading: true });
    await openExportMenu('导出 Excel');

    expect(await screen.findByText('将查询所选时间范围的数据后生成文件。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '查询并导出' })).toBeTruthy();
  });

  it('clears the protected preview when authorization is revoked before download', async () => {
    const fetchInsight = vi
      .fn()
      .mockResolvedValueOnce({ summary: baseProps.summary, trend: baseProps.trend })
      .mockRejectedValueOnce(new Error('无权查看平台用量'));
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click');
    try {
      renderExport({ refreshBeforeExport: true, fetchInsight });
      await openExportMenu('导出 PNG');
      fireEvent.click(screen.getByRole('button', { name: '查询并生成预览' }));
      await screen.findByAltText('用量洞察导出预览');
      fireEvent.click(screen.getByRole('button', { name: '确认下载' }));
      expect(await screen.findByText('无权查看平台用量')).toBeTruthy();
      expect(screen.queryByAltText('用量洞察导出预览')).toBeNull();
      expect(fetchInsight).toHaveBeenCalledTimes(2);
      expect(download).not.toHaveBeenCalled();
    } finally {
      download.mockRestore();
    }
  });

  it('shows png preview before download and allows reconfigure', async () => {
    let resolveFetch: ((value: unknown) => void) | undefined;
    const fetchInsight = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        })
    );

    renderExport({ insightLoading: true, fetchInsight });
    await openExportMenu('导出 PNG');
    fireEvent.click(screen.getByRole('button', { name: '查询并生成预览' }));

    expect(
      await screen.findByText(
        '导出进行中，请勿刷新或离开本页面，否则导出数据会丢失，需要重新开始。'
      )
    ).toBeTruthy();
    expect(screen.getByText(/正在读取所选时间范围的趋势与分布/)).toBeTruthy();
    expect(fetchInsight).toHaveBeenCalledTimes(1);

    resolveFetch?.({
      summary: baseProps.summary,
      trend: baseProps.trend
    });

    expect(await screen.findByAltText('用量洞察导出预览')).toBeTruthy();
    expect(screen.getByRole('button', { name: '确认下载' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '重新选择' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '重新生成' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '重新选择' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '查询并生成预览' })).toBeTruthy();
    });
  });
});
