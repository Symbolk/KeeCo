import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invokeOffice, listOfficeProposals } from '@keeco/plugins/builtin/office/client/api/office';
import {
  type OfficeDocument,
  type OfficeProposalSummary,
  type OfficeSelection
} from '@keeco/shared/api/types/office';
import { OfficeDocumentEditor, type OfficeProposalReviewActions } from './OfficeDocumentEditor';
import type { OfficeEditorProps } from './officeUI/contracts';
import { ApiError } from '@keeco/shared/api/errors';

vi.mock('@keeco/plugins/builtin/office/client/api/office', async (original) => ({
  ...(await original<typeof import('@keeco/plugins/builtin/office/client/api/office')>()),
  invokeOffice: vi.fn(),
  fetchOfficeCapabilities: vi.fn(async () => ({})),
  listOfficeProposals: vi.fn()
}));
// Exercise the real editor/session boundary without mounting the lazy document renderer.
vi.mock('./officeUI/surfaces', () => ({
  OfficeWordSurface: ({ onSelection }: OfficeEditorProps['docx']) => (
    <button onClick={() => onSelection?.({ blockId: 'p1', startCharacter: 0, endCharacter: 2 })}>
      选择当前文字
    </button>
  ),
  OfficeSheetSurface: () => null,
  OfficeSlidesSurface: () => null,
  OfficePdfSurface: () => null,
  OfficeSourceSurface: () => null
}));

const version = (revision: number): OfficeDocument => ({
  documentId: 'doc',
  name: '报告.docx',
  version: revision,
  digest: String(revision).repeat(64),
  format: 'docx',
  result: {
    inspect: { kind: 'docx', blocks: [{ blockId: 'p1', type: 'paragraph', text: '原文内容' }] }
  }
});
const whole: OfficeSelection = {
  documentId: 'doc',
  version: 1,
  digest: '1'.repeat(64),
  format: 'docx',
  name: '报告.docx',
  label: '报告.docx'
};
let current: OfficeDocument;
let proposal: OfficeProposalSummary;
let actions: OfficeProposalReviewActions | undefined;
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  actions = undefined;
  current = version(1);
  proposal = {
    proposalId: 'proposal',
    baseVersion: 1,
    proposalDigest: 'p'.repeat(64),
    status: 'pending',
    reviewScopes: [whole]
  };
  vi.mocked(listOfficeProposals).mockImplementation(async () =>
    current.version === 1 ? [proposal] : []
  );
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'confirm') current = version(2);
    return current;
  });
});
afterEach(cleanup);

async function confirm() {
  await waitFor(() => expect(actions).toBeDefined());
  await waitFor(() => expect(screen.getByRole('button', { name: '采纳' })).toBeTruthy());
  await act(async () => {
    expect(await actions!.confirm('proposal')).toBe(true);
  });
}

it('continues an explicitly whole-document proposal with the freshly inspected accepted version', async () => {
  const request = vi.fn();
  render(
    <OfficeDocumentEditor
      documentId="doc"
      name="报告.docx"
      onClose={() => {}}
      onRequestAgentEdit={request}
      registerProposalReviewActions={(value) => {
        actions = value;
      }}
    />
  );
  await confirm();
  expect(request).toHaveBeenCalledExactlyOnceWith(
    {
      documentId: 'doc',
      version: 2,
      digest: '2'.repeat(64),
      format: 'docx',
      name: '报告.docx',
      label: '报告.docx',
      attachmentId: undefined
    },
    []
  );
});

it.each([
  { blockId: 'p1' },
  { blockId: 'p1', startCharacter: 0, endCharacter: 2 },
  { startCharacter: 0, endCharacter: 2 },
  { slideId: 'slide-1' },
  { sheetId: 'sheet-1', range: 'A1:B2' },
  { page: 1 },
  { digest: 'stale'.repeat(13).slice(0, 64) },
  { documentId: 'different-document' },
  { version: 0 }
])('does not renew a narrower proposal scope after accepting it: %j', async (scope) => {
  proposal.reviewScopes = [{ ...whole, ...scope }];
  const request = vi.fn();
  render(
    <OfficeDocumentEditor
      documentId="doc"
      name="报告.docx"
      onClose={() => {}}
      onRequestAgentEdit={request}
      registerProposalReviewActions={(value) => {
        actions = value;
      }}
    />
  );
  await confirm();
  expect(request).not.toHaveBeenCalled();
});

it('does not continue a proposal without sealed explicit reference scopes', async () => {
  proposal.reviewScopes = undefined;
  const request = vi.fn();
  render(
    <OfficeDocumentEditor
      documentId="doc"
      name="报告.docx"
      onClose={() => {}}
      onRequestAgentEdit={request}
      registerProposalReviewActions={(value) => {
        actions = value;
      }}
    />
  );
  await confirm();
  expect(request).not.toHaveBeenCalled();
});

it('does not publish a new reference when confirmation succeeds but loading the saved content fails', async () => {
  const request = vi.fn();
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'confirm') current = version(2);
    if (operation === 'inspect' && current.version === 2) throw new ApiError(503, 'Unavailable');
    return current;
  });
  render(
    <OfficeDocumentEditor
      documentId="doc"
      name="报告.docx"
      onClose={() => {}}
      onRequestAgentEdit={request}
      registerProposalReviewActions={(value) => {
        actions = value;
      }}
    />
  );
  await screen.findByRole('button', { name: '采纳' });
  await act(async () => {
    expect(await actions!.confirm('proposal')).toBe(false);
  });
  expect(request).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '载入最新版' })).toBeTruthy();
});

it('requires a new selection instead of stamping old character offsets with the accepted version', async () => {
  const selection = vi.fn();
  const request = vi.fn();
  render(
    <OfficeDocumentEditor
      documentId="doc"
      name="报告.docx"
      onClose={() => {}}
      onSelection={selection}
      onRequestAgentEdit={request}
      registerProposalReviewActions={(value) => {
        actions = value;
      }}
    />
  );
  fireEvent.click(await screen.findByRole('button', { name: '选择当前文字' }));
  expect(selection).toHaveBeenLastCalledWith(
    expect.objectContaining({ version: 1, startCharacter: 0, endCharacter: 2 })
  );
  await confirm();
  expect(selection).toHaveBeenLastCalledWith(undefined);
  expect(screen.queryByRole('button', { name: '交给 AI 修改' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '选择当前文字' }));
  fireEvent.click(screen.getByRole('button', { name: '交给 AI 修改' }));
  expect(request).toHaveBeenLastCalledWith(
    expect.objectContaining({
      version: 2,
      digest: '2'.repeat(64),
      startCharacter: 0,
      endCharacter: 2
    }),
    []
  );
});

it('does not turn a stale focused range into a whole-document reference', async () => {
  current = version(2);
  const selection = vi.fn();
  render(
    <OfficeDocumentEditor
      documentId="doc"
      name="报告.docx"
      onClose={() => {}}
      onSelection={selection}
      onRequestAgentEdit={vi.fn()}
      focusRequest={{
        id: 'focus',
        selection: { ...whole, blockId: 'p1', startCharacter: 0, endCharacter: 2 }
      }}
    />
  );
  await screen.findByRole('button', { name: '选择当前文字' });
  await waitFor(() => expect(selection).toHaveBeenLastCalledWith(undefined));
  expect(screen.queryByRole('button', { name: '交给 AI 修改' })).toBeNull();
});
