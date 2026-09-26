import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const formControlStyles = readFileSync(resolve(__dirname, 'form-controls.css'), 'utf8');
const adminStylesEntry = readFileSync(resolve(__dirname, '../styles.css'), 'utf8');
const appStylesEntry = readFileSync(resolve(__dirname, '../../app/styles.css'), 'utf8');
const appConsoleNavStyles = readFileSync(
  resolve(__dirname, '../../app/shells/AppConsoleNavigation.css'),
  'utf8'
);
const appDesignOverrides = readFileSync(
  resolve(__dirname, '../../app/styles/design-overrides.css'),
  'utf8'
);
const dataProTableStyles = readFileSync(
  resolve(__dirname, '../../shared/ui/DataProTable.css'),
  'utf8'
);
const adminAppSource = readFileSync(resolve(__dirname, '../App.tsx'), 'utf8');

describe('admin form controls', () => {
  it('is loaded by the admin stylesheet entry', () => {
    expect(adminStylesEntry).toMatch(/@import '\.\/styles\/form-controls\.css'/);
  });

  it('is loaded after user-home portal CSS so admin fields win the cascade', () => {
    expect(appStylesEntry).toMatch(
      /AppConsoleNavigation\.css[\s\S]*@import '\.\.\/admin\/styles\/form-controls\.css'/
    );
  });

  it('keeps the caret visible on empty outlined fields', () => {
    expect(formControlStyles).toMatch(
      /html \.ant-input:placeholder-shown[\s\S]*text-overflow:\s*clip\s*!important/
    );
    expect(formControlStyles).toMatch(/caret-color:\s*var\(\s*--admin-color-text-body/);
    expect(formControlStyles).toMatch(
      /\.ant-input-affix-wrapper > input\.ant-input[\s\S]*background-color:\s*transparent[\s\S]*caret-color:\s*var\(\s*--admin-color-text-body/
    );
    expect(dataProTableStyles).toMatch(
      /\.data-pro-table \.ant-pro-table-search[\s\S]*text-overflow:\s*clip\s*!important/
    );
  });

  it('uses system geometry with the original outlined form fallback', () => {
    expect(adminAppSource).toMatch(/variant="outlined"/);
    expect(adminAppSource).toMatch(/controlHeight:\s*32/);
    expect(adminAppSource).toMatch(/borderRadius:\s*6/);
    expect(adminAppSource).toMatch(/Input:\s*stockFormControlTokens/);
    expect(adminAppSource).toMatch(/Button:\s*stockButtonTokens/);
    expect(formControlStyles).toMatch(
      /\.self-theme \.admin-console-shell \.ant-input-affix-wrapper[\s\S]*border-radius:\s*var\(--system-control-radius, 6px\)\s*!important/
    );
    expect(dataProTableStyles).toMatch(
      /\.data-pro-table \.ant-pro-table-search \.ant-input-affix-wrapper[\s\S]*border-radius:\s*var\(--system-control-radius, 6px\)\s*!important/
    );
  });

  it('sizes query, toolbar, and form actions one step down from the previous 38px controls', () => {
    expect(adminAppSource).toMatch(/controlHeightLG:\s*32/);
    expect(adminAppSource).toMatch(/stockButtonTokens[\s\S]*controlHeight:\s*32/);
    expect(formControlStyles).toMatch(
      /\.ant-pro-table-search \.ant-btn[\s\S]*height:\s*var\(--system-control-height, 32px\)/
    );
    expect(formControlStyles).toMatch(
      /\.ant-pro-table-list-toolbar \.ant-btn:not\(\.ant-btn-icon-only\)[\s\S]*height:\s*var\(--system-control-height, 32px\)/
    );
    expect(formControlStyles).toMatch(
      /\.tm-form-actions \.ant-btn:not\(\.ant-btn-sm\):not\(\.ant-btn-icon-only\)[\s\S]*height:\s*var\(--system-control-height, 32px\)/
    );
    expect(formControlStyles).toMatch(
      /\.app-table-query-actions \.ant-btn[\s\S]*height:\s*var\(--system-control-height, 32px\)/
    );
    expect(formControlStyles).toMatch(
      /\.app-table-toolbar\s+\.ant-btn:not\(\.ant-btn-sm\):not\(\.ant-btn-icon-only\)[\s\S]*height:\s*var\(--system-control-height, 32px\)/
    );
    expect(dataProTableStyles).toMatch(
      /\.data-pro-table \.ant-pro-table-search \.ant-btn-lg[\s\S]*height:\s*var\(--system-control-height, 32px\)/
    );
  });

  it('stops user-home pill styles from restyling admin and tenant consoles', () => {
    expect(appConsoleNavStyles).toMatch(
      /\.self-theme:not\(:has\(\.admin-console-shell\)\)[\s\S]*\.ant-input-affix-wrapper/
    );
    expect(appDesignOverrides).toMatch(
      /\.self-theme:not\(:has\(\.admin-console-shell\)\) \.ant-input-affix-wrapper/
    );
    expect(appDesignOverrides).not.toMatch(/^\.ant-input,\s*$/m);
  });
});
