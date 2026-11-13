import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ApprovalReceipt } from './ApprovalReceipt';
afterEach(cleanup);
it('keeps a decided approval compact with its audit details preserved', () => {
  render(
    <ApprovalReceipt
      title="编辑文档"
      result="已允许"
      submittedBy="owner-id"
      status="approved"
      label="授权结果"
    />
  );
  const receipt = screen.getByLabelText('授权结果');
  expect(receipt.tagName).toBe('DETAILS');
  expect(receipt.hasAttribute('open')).toBe(false);
  expect(receipt.querySelector('summary')?.textContent).toBe('编辑文档已允许');
  expect(receipt.textContent).toContain('owner-id');
});
