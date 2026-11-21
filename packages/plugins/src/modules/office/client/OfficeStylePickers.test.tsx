import { selectOption } from '@keeco/shared/test/selectOption';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfficeColorPicker, OfficeThemeAuthoring, OfficeThemeGallery } from './OfficeStylePickers';

afterEach(cleanup);
async function chooseColor(label: string, value: string) {
  fireEvent.click(screen.getByRole('button', { name: label }));
  const panel = await screen.findByRole('region', { name: `${label}调色板` });
  const hex = within(panel).getByRole('textbox');
  fireEvent.change(hex, { target: { value: value.slice(1) } });
  fireEvent.blur(hex);
  fireEvent.click(screen.getByRole('button', { name: label }));
}

const themes = {
  business: {
    label: '简约商务',
    ink: '19344B',
    accent: '396FC5',
    paper: 'FFFFFF',
    soft: 'EEF3FA',
    muted: '5E7288'
  },
  report: {
    label: '项目汇报',
    ink: '202B46',
    accent: '327E99',
    paper: 'F8FAFD',
    soft: 'E7EEF6',
    muted: '64758E'
  }
};
const passedPreflight = {
  totalSlides: 3,
  checkedSlides: 3,
  safeToApply: true,
  issues: []
};

it('previews a visual standard without saving and applies only on the explicit action', async () => {
  const onPick = vi.fn().mockResolvedValue(true);
  const onPreview = vi.fn().mockResolvedValue([
    { slideId: 'current', label: '当前页 · 2', svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' },
    { slideId: 'cover', label: '首页 · 1', svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' },
    { slideId: 'last', label: '末页 · 3', svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' }
  ]);
  const onPreflight = vi.fn().mockResolvedValue(passedPreflight);
  render(
    <OfficeThemeGallery
      themes={themes}
      selected="business"
      previewIdentity="doc:1:digest:slide"
      sourceSlideId="current"
      sourceSvg='<svg xmlns="http://www.w3.org/2000/svg"><text>原稿</text></svg>'
      onPreview={onPreview}
      onPreflight={onPreflight}
      onPick={onPick}
    >
      <button type="button">视觉规范</button>
    </OfficeThemeGallery>
  );
  fireEvent.click(screen.getByRole('button', { name: '视觉规范' }));
  expect(document.querySelector('.office-float-overlay.office-theme-gallery-overlay')).toBeTruthy();
  expect(screen.getByText(/保留当前模板、版式和形状/)).toBeTruthy();
  expect(screen.getByText(/整套设计方案/)).toBeTruthy();
  const gallery = screen.getByRole('listbox', { name: '视觉规范画廊' });
  const cards = within(gallery).getAllByRole('option');
  expect(cards).toHaveLength(2);
  expect(within(gallery).queryByText('科技紫')).toBeNull();
  fireEvent.click(within(gallery).getByText('项目汇报'));
  expect(onPreview).toHaveBeenCalledWith('report');
  expect(onPreflight).toHaveBeenCalledWith('report');
  expect(onPick).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(screen.getByRole('img', { name: '当前页 · 2应用候选视觉规范后的预览' })).toBeTruthy()
  );
  expect(screen.getByRole('img', { name: '当前页 · 2当前视觉效果' })).toBeTruthy();
  expect(
    within(screen.getByRole('group', { name: '预览页面' })).getAllByRole('button')
  ).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: '首页 · 1' }));
  expect(screen.getByRole('img', { name: '首页 · 1应用候选视觉规范后的预览' })).toBeTruthy();
  expect(screen.queryByRole('img', { name: '首页 · 1当前视觉效果' })).toBeNull();
  expect(cards[1]?.getAttribute('aria-selected')).toBe('true');
  expect(screen.getByText('已检查全篇 3/3 页')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '应用到整份文稿' }));
  await waitFor(() => expect(onPick).toHaveBeenCalledWith('report'));
});

it('filters the theme library without discarding the source-bound candidate preview', async () => {
  const onPreview = vi
    .fn()
    .mockResolvedValue([
      { slideId: 'slide', label: '当前页', svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' }
    ]);
  render(
    <OfficeThemeGallery
      themes={themes}
      selected=""
      previewIdentity="doc:1:digest:slide"
      onPreview={onPreview}
      onPreflight={vi.fn().mockResolvedValue(passedPreflight)}
      onPick={vi.fn().mockResolvedValue(true)}
    >
      <button type="button">视觉规范</button>
    </OfficeThemeGallery>
  );
  fireEvent.click(screen.getByRole('button', { name: '视觉规范' }));
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索视觉规范' }), {
    target: { value: '项目' }
  });
  const gallery = screen.getByRole('listbox', { name: '视觉规范画廊' });
  expect(within(gallery).getAllByRole('option')).toHaveLength(1);
  expect(within(gallery).queryByText('简约商务')).toBeNull();
  fireEvent.click(within(gallery).getByRole('option', { name: /项目汇报/ }));
  await waitFor(() =>
    expect(screen.getByRole('img', { name: '当前页应用候选视觉规范后的预览' })).toBeTruthy()
  );
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索视觉规范' }), {
    target: { value: '不存在' }
  });
  expect(screen.getByText(/没有匹配的视觉规范/)).toBeTruthy();
  expect(screen.getByRole('img', { name: '当前页应用候选视觉规范后的预览' })).toBeTruthy();
  expect(onPreview).toHaveBeenCalledTimes(1);
});

it('invalidates a candidate preview when the document version changes', async () => {
  const onPick = vi.fn().mockResolvedValue(true);
  const onPreview = vi
    .fn()
    .mockResolvedValue([
      { slideId: 'slide', label: '当前页', svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' }
    ]);
  const view = render(
    <OfficeThemeGallery
      themes={themes}
      selected=""
      previewIdentity="doc:1:old:slide"
      onPreview={onPreview}
      onPreflight={vi.fn().mockResolvedValue(passedPreflight)}
      onPick={onPick}
    >
      <button type="button">视觉规范</button>
    </OfficeThemeGallery>
  );
  fireEvent.click(screen.getByRole('button', { name: '视觉规范' }));
  fireEvent.click(screen.getByRole('option', { name: /项目汇报/ }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '应用到整份文稿' }).hasAttribute('disabled')).toBe(
      false
    )
  );
  view.rerender(
    <OfficeThemeGallery
      themes={themes}
      selected=""
      previewIdentity="doc:2:new:slide"
      onPreview={onPreview}
      onPreflight={vi.fn().mockResolvedValue(passedPreflight)}
      onPick={onPick}
    >
      <button type="button">视觉规范</button>
    </OfficeThemeGallery>
  );
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '应用到整份文稿' }).hasAttribute('disabled')).toBe(
      true
    )
  );
  expect(onPick).not.toHaveBeenCalled();
});

it('does not offer whole-deck application when no page can be previewed', async () => {
  const onPick = vi.fn().mockResolvedValue(true);
  render(
    <OfficeThemeGallery
      themes={themes}
      selected=""
      previewIdentity="doc:1:digest:slide"
      onPreview={vi.fn().mockResolvedValue([])}
      onPreflight={vi.fn().mockResolvedValue(passedPreflight)}
      onPick={onPick}
    >
      <button type="button">视觉规范</button>
    </OfficeThemeGallery>
  );
  fireEvent.click(screen.getByRole('button', { name: '视觉规范' }));
  fireEvent.click(screen.getByRole('option', { name: /项目汇报/ }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('未能生成'));
  expect(screen.getByRole('button', { name: '应用到整份文稿' }).hasAttribute('disabled')).toBe(
    true
  );
  expect(onPick).not.toHaveBeenCalled();
});

it('shows full-deck diagnostics and blocks application when another slide overflows', async () => {
  const onPick = vi.fn().mockResolvedValue(true);
  render(
    <OfficeThemeGallery
      themes={themes}
      selected=""
      previewIdentity="doc:1:digest:slide"
      onPreview={vi
        .fn()
        .mockResolvedValue([
          { slideId: 'slide', label: '当前页', svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' }
        ])}
      onPreflight={vi.fn().mockResolvedValue({
        totalSlides: 3,
        checkedSlides: 3,
        safeToApply: false,
        issues: [
          {
            slideId: 'slide-3',
            label: '第 3 页',
            missingCount: 0,
            overflowCount: 2,
            baselineMissingCount: 0,
            baselineOverflowCount: 0,
            introducedMissingCount: 0,
            introducedOverflowCount: 2,
            worsenedOverflowCount: 0,
            unsupportedVisualCount: 0
          }
        ]
      })}
      onPick={onPick}
    >
      <button type="button">视觉规范</button>
    </OfficeThemeGallery>
  );
  fireEvent.click(screen.getByRole('button', { name: '视觉规范' }));
  fireEvent.click(screen.getByRole('option', { name: /项目汇报/ }));
  await waitFor(() => expect(screen.getByText(/第 3 页：新增 2 处文字溢出/)).toBeTruthy());
  expect(screen.getByRole('button', { name: '应用到整份文稿' }).hasAttribute('disabled')).toBe(
    true
  );
  expect(onPick).not.toHaveBeenCalled();
});

it('allows a theme that does not worsen an existing overflow and labels the inherited problem', async () => {
  const onPick = vi.fn().mockResolvedValue(true);
  render(
    <OfficeThemeGallery
      themes={themes}
      selected=""
      previewIdentity="doc:1:digest:slide"
      onPreview={vi
        .fn()
        .mockResolvedValue([
          { slideId: 'slide', label: '当前页', svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' }
        ])}
      onPreflight={vi.fn().mockResolvedValue({
        totalSlides: 1,
        checkedSlides: 1,
        safeToApply: true,
        issues: [
          {
            slideId: 'slide',
            label: '第 1 页',
            missingCount: 0,
            overflowCount: 1,
            baselineMissingCount: 0,
            baselineOverflowCount: 1,
            introducedMissingCount: 0,
            introducedOverflowCount: 0,
            worsenedOverflowCount: 0,
            unsupportedVisualCount: 0
          }
        ]
      })}
      onPick={onPick}
    >
      <button type="button">视觉规范</button>
    </OfficeThemeGallery>
  );
  fireEvent.click(screen.getByRole('button', { name: '视觉规范' }));
  fireEvent.click(screen.getByRole('option', { name: /项目汇报/ }));
  await waitFor(() => expect(screen.getByText(/原稿已有 1 页存在溢出/)).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: '应用到整份文稿' }));
  await waitFor(() => expect(onPick).toHaveBeenCalledWith('report'));
});

it('blocks application when a theme worsens an existing overflow', async () => {
  const onPick = vi.fn().mockResolvedValue(true);
  render(
    <OfficeThemeGallery
      themes={themes}
      selected=""
      previewIdentity="doc:1:digest:slide"
      onPreview={vi
        .fn()
        .mockResolvedValue([
          { slideId: 'slide', label: '当前页', svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' }
        ])}
      onPreflight={vi.fn().mockResolvedValue({
        totalSlides: 1,
        checkedSlides: 1,
        safeToApply: false,
        issues: [
          {
            slideId: 'slide',
            label: '第 1 页',
            missingCount: 0,
            overflowCount: 1,
            baselineMissingCount: 0,
            baselineOverflowCount: 1,
            introducedMissingCount: 0,
            introducedOverflowCount: 0,
            worsenedOverflowCount: 1,
            unsupportedVisualCount: 0
          }
        ]
      })}
      onPick={onPick}
    >
      <button type="button">视觉规范</button>
    </OfficeThemeGallery>
  );
  fireEvent.click(screen.getByRole('button', { name: '视觉规范' }));
  fireEvent.click(screen.getByRole('option', { name: /项目汇报/ }));
  await waitFor(() => expect(screen.getByText(/加重 1 处/)).toBeTruthy());
  expect(screen.getByRole('button', { name: '应用到整份文稿' }).hasAttribute('disabled')).toBe(
    true
  );
  expect(onPick).not.toHaveBeenCalled();
});

it('rejects an incomplete full-deck check even when a sample preview exists', async () => {
  render(
    <OfficeThemeGallery
      themes={themes}
      selected=""
      previewIdentity="doc:1:digest:slide"
      onPreview={vi
        .fn()
        .mockResolvedValue([
          { slideId: 'slide', label: '当前页', svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' }
        ])}
      onPreflight={vi.fn().mockResolvedValue({ ...passedPreflight, checkedSlides: 2 })}
      onPick={vi.fn().mockResolvedValue(true)}
    >
      <button type="button">视觉规范</button>
    </OfficeThemeGallery>
  );
  fireEvent.click(screen.getByRole('button', { name: '视觉规范' }));
  fireEvent.click(screen.getByRole('option', { name: /项目汇报/ }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('预检不完整'));
  expect(screen.getByRole('button', { name: '应用到整份文稿' }).hasAttribute('disabled')).toBe(
    true
  );
});

it('offers theme colors, standard colors and a transparent cell for fills', () => {
  const onChange = vi.fn();
  render(
    <OfficeColorPicker
      label="填充颜色"
      theme={themes.business}
      allowTransparent
      onChange={onChange}
    >
      <button type="button">填充</button>
    </OfficeColorPicker>
  );
  fireEvent.click(screen.getByRole('button', { name: '填充' }));
  expect(document.querySelector('.office-float-overlay.office-color-overlay')).toBeTruthy();
  const palette = screen.getByRole('listbox', { name: '填充颜色' });
  expect(within(palette).getByText('主题色')).toBeTruthy();
  expect(within(palette).getByText('标准色')).toBeTruthy();
  fireEvent.click(within(palette).getByRole('option', { name: '#396FC5' }));
  expect(onChange).toHaveBeenCalledWith('#396FC5');
  fireEvent.click(within(palette).getByRole('option', { name: '无填充' }));
  expect(onChange).toHaveBeenLastCalledWith(undefined);
});

it('keeps the palette usable without a theme context', () => {
  const onChange = vi.fn();
  render(
    <OfficeColorPicker label="文字颜色" onChange={onChange}>
      <button type="button">字色</button>
    </OfficeColorPicker>
  );
  fireEvent.click(screen.getByRole('button', { name: '字色' }));
  const palette = screen.getByRole('listbox', { name: '文字颜色' });
  expect(within(palette).queryByText('主题色')).toBeNull();
  fireEvent.click(within(palette).getByRole('option', { name: '#1677FF' }));
  expect(onChange).toHaveBeenCalledWith('#1677FF');
});

it('closes a picked highlight and keeps it closed through saving and updated color props', async () => {
  const onChange = vi.fn();
  const picker = (disabled: boolean, value?: string) => (
    <OfficeColorPicker
      label="文本高亮颜色"
      value={value}
      disabled={disabled}
      allowTransparent
      transparentLabel="无高亮"
      closeOnPick
      onChange={onChange}
    >
      <button type="button" disabled={disabled}>
        高亮
      </button>
    </OfficeColorPicker>
  );
  const view = render(picker(false));
  fireEvent.click(screen.getByRole('button', { name: '高亮' }));
  const palette = await screen.findByRole('listbox', { name: '文本高亮颜色' });
  fireEvent.click(within(palette).getByRole('option', { name: '#FADB14' }));
  expect(onChange).toHaveBeenCalledWith('#FADB14');
  await waitFor(() => expect(screen.queryByRole('listbox', { name: '文本高亮颜色' })).toBeNull());
  view.rerender(picker(true, '#FADB14'));
  view.rerender(picker(false, '#FADB14'));
  expect(screen.queryByRole('listbox', { name: '文本高亮颜色' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '高亮' }));
  const reopened = await screen.findByRole('listbox', { name: '文本高亮颜色' });
  expect(
    within(reopened).getByRole('option', { name: '#FADB14' }).getAttribute('aria-selected')
  ).toBe('true');
});

it('forgets an open palette when disabled and returns focus after Escape without reopening on refresh', async () => {
  const picker = (disabled: boolean, value = '#FADB14') => (
    <OfficeColorPicker
      label="文本高亮颜色"
      value={value}
      disabled={disabled}
      closeOnPick
      onChange={vi.fn()}
    >
      <button type="button" disabled={disabled}>
        高亮
      </button>
    </OfficeColorPicker>
  );
  const view = render(picker(false));
  fireEvent.click(screen.getByRole('button', { name: '高亮' }));
  await screen.findByRole('listbox', { name: '文本高亮颜色' });
  view.rerender(picker(true));
  await waitFor(() => expect(screen.queryByRole('listbox', { name: '文本高亮颜色' })).toBeNull());
  view.rerender(picker(false));
  expect(screen.queryByRole('listbox', { name: '文本高亮颜色' })).toBeNull();
  const trigger = screen.getByRole('button', { name: '高亮' });
  fireEvent.click(trigger);
  const palette = await screen.findByRole('listbox', { name: '文本高亮颜色' });
  const color = within(palette).getByRole('option', { name: '#FADB14' });
  color.focus();
  fireEvent.keyDown(color, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('listbox', { name: '文本高亮颜色' })).toBeNull());
  expect(document.activeElement).toBe(trigger);
  view.rerender(picker(false, '#52C41A'));
  expect(screen.queryByRole('listbox', { name: '文本高亮颜色' })).toBeNull();
});

it('previews combined brand changes before saving the checked candidate', async () => {
  const onPreview = vi.fn().mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg"/>');
  const onPreflight = vi.fn().mockResolvedValue(passedPreflight);
  const onApply = vi.fn().mockResolvedValue(true);
  render(
    <OfficeThemeAuthoring
      theme={{
        ...themes.business,
        accent: 'FF5A00',
        fonts: {
          majorLatin: 'Arial',
          majorEa: '微软雅黑',
          minorLatin: 'Calibri',
          minorEa: '微软雅黑'
        }
      }}
      masterBackground="#F4F1EA"
      previewIdentity="doc:1:digest:slide"
      sourceSvg='<svg xmlns="http://www.w3.org/2000/svg"/>'
      onPreview={onPreview}
      onPreflight={onPreflight}
      onApply={onApply}
    >
      <button type="button">品牌规范</button>
    </OfficeThemeAuthoring>
  );
  fireEvent.click(screen.getByRole('button', { name: '品牌规范' }));
  fireEvent.click(screen.getByRole('button', { name: '品牌色 强调色' }));
  expect(
    (
      within(screen.getByRole('region', { name: '品牌色 强调色调色板' })).getByRole(
        'textbox'
      ) as HTMLInputElement
    ).value.toLowerCase()
  ).toBe('ff5a00');
  fireEvent.click(screen.getByRole('button', { name: '品牌色 强调色' }));
  expect(screen.getByRole('button', { name: '母版背景' })).toBeTruthy();
  await selectOption(screen.getByLabelText('中文标题字体'), '楷体');
  await selectOption(screen.getByLabelText('中文正文字体'), '宋体');
  await chooseColor('品牌色 强调色', '#eeddcc');
  await chooseColor('母版背景', '#f5f2eb');
  expect(onApply).not.toHaveBeenCalled();
  expect(
    (screen.getByRole('button', { name: '应用到整份文稿' }) as HTMLButtonElement).disabled
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '预览并检查全篇' }));
  const commands = [
    { type: 'setThemeFonts', majorEa: '楷体', minorEa: '宋体' },
    { type: 'setThemeColors', colors: { accent: '#eeddcc' } },
    { type: 'setMasterBackground', color: '#f5f2eb' }
  ];
  await waitFor(() => expect(onPreview).toHaveBeenCalledWith(commands));
  expect(onPreflight).toHaveBeenCalledWith(commands);
  await waitFor(() =>
    expect(screen.getByRole('img', { name: '自定义品牌规范候选预览' })).toBeTruthy()
  );
  expect(screen.getByText('已检查全篇 3/3 页')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '应用到整份文稿' }));
  await waitFor(() => expect(onApply).toHaveBeenCalledWith(commands));
});

it('invalidates a custom brand preview after another edit and blocks unsafe candidates', async () => {
  const onPreview = vi.fn().mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg"/>');
  const onApply = vi.fn().mockResolvedValue(true);
  const onPreflight = vi.fn().mockResolvedValue({
    ...passedPreflight,
    safeToApply: false,
    issues: [
      {
        slideId: 'slide-1',
        introducedOverflowCount: 1,
        introducedMissingCount: 0,
        worsenedOverflowCount: 0,
        baselineOverflowCount: 0,
        baselineMissingCount: 0,
        missingCount: 0,
        overflowCount: 1,
        unsupportedVisualCount: 0
      }
    ]
  });
  render(
    <OfficeThemeAuthoring
      theme={themes.business}
      previewIdentity="doc:1:digest:slide"
      onPreview={onPreview}
      onPreflight={onPreflight}
      onApply={onApply}
    >
      <button type="button">品牌规范</button>
    </OfficeThemeAuthoring>
  );
  fireEvent.click(screen.getByRole('button', { name: '品牌规范' }));
  await chooseColor('品牌色 强调色', '#eeddcc');
  fireEvent.click(screen.getByRole('button', { name: '预览并检查全篇' }));
  await waitFor(() => expect(screen.getByText(/出现新增或加重的文字溢出/)).toBeTruthy());
  expect(
    (screen.getByRole('button', { name: '应用到整份文稿' }) as HTMLButtonElement).disabled
  ).toBe(true);
  await chooseColor('品牌色 强调色', '#aabbcc');
  expect(screen.queryByRole('img', { name: '自定义品牌规范候选预览' })).toBeNull();
  expect(onApply).not.toHaveBeenCalled();
});

it('discards a checked custom brand candidate when the source revision changes', async () => {
  const onPreview = vi.fn().mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg"/>');
  const onPreflight = vi.fn().mockResolvedValue(passedPreflight);
  const onApply = vi.fn().mockResolvedValue(true);
  const view = (identity: string) => (
    <OfficeThemeAuthoring
      theme={themes.business}
      previewIdentity={identity}
      onPreview={onPreview}
      onPreflight={onPreflight}
      onApply={onApply}
    >
      <button type="button">品牌规范</button>
    </OfficeThemeAuthoring>
  );
  const { rerender } = render(view('doc:1:digest:slide'));
  fireEvent.click(screen.getByRole('button', { name: '品牌规范' }));
  await chooseColor('品牌色 强调色', '#eeddcc');
  fireEvent.click(screen.getByRole('button', { name: '预览并检查全篇' }));
  await waitFor(() =>
    expect(screen.getByRole('img', { name: '自定义品牌规范候选预览' })).toBeTruthy()
  );
  expect(
    (screen.getByRole('button', { name: '应用到整份文稿' }) as HTMLButtonElement).disabled
  ).toBe(false);
  rerender(view('doc:2:new-digest:slide'));
  await waitFor(() =>
    expect(screen.queryByRole('img', { name: '自定义品牌规范候选预览' })).toBeNull()
  );
  expect(
    (screen.getByRole('button', { name: '应用到整份文稿' }) as HTMLButtonElement).disabled
  ).toBe(true);
  expect(onApply).not.toHaveBeenCalled();
});
