import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { selectOption } from '@keeco/shared/test/selectOption';
import type { ComponentProps } from 'react';
import type { OfficeElement, OfficeSelection } from '@keeco/shared/api/types/office';
import { OfficePptEditor } from './OfficePptEditor';
import { OfficePptTextEditor, selectOfficeTextRange } from './OfficePptTextEditor';
import { insertSlideLayoutIds } from './OfficePptAdvancedTools';
import { OfficeViewActive } from './officeViewState';
import type { OfficeSession } from './useOfficeSession';

it('offers the package layouts when a presentation has a cover layout', () => {
  expect(
    insertSlideLayoutIds([
      'cover',
      'agenda',
      'section',
      'bullets',
      'columns',
      'comparison',
      'picture',
      'data',
      'quote',
      'end'
    ])
  ).toEqual([
    'cover',
    'agenda',
    'section',
    'bullets',
    'columns',
    'comparison',
    'picture',
    'data',
    'quote',
    'end'
  ]);
  expect(insertSlideLayoutIds(undefined)).toContain('hero');
  expect(insertSlideLayoutIds(['Blank'])).toContain('steps');
});

const elements: OfficeElement[] = ['标题', '说明'].map((name, index) => ({
  elementId: `shape-${index}`,
  name,
  text: name,
  kind: 'shape',
  capability: 'editableVerified',
  paragraphs: [
    {
      paragraphId: `paragraph-${index}`,
      text: name,
      runs: [{ startScalar: 0, endScalar: [...name].length }]
    }
  ],
  transformEditable: true,
  xEmu: 100_000,
  yEmu: 100_000 + index * 600_000,
  cxEmu: 1_000_000,
  cyEmu: 500_000
}));
const session = {
  document: {
    documentId: 'deck',
    version: 1,
    digest: 'v1',
    format: 'pptx',
    result: { inspect: {} }
  },
  values: {},
  capabilities: {},
  apply: vi.fn(),
  prepareAgentReference: vi.fn()
} as unknown as OfficeSession;
const selection = (element?: OfficeElement, slideId = 'slide-1'): OfficeSelection => ({
  documentId: 'deck',
  version: 1,
  digest: 'v1',
  format: 'pptx',
  name: '发布.pptx',
  slideId,
  elementId: element?.elementId,
  label: `第 1 页 · ${element?.name ?? '整页'}`
});
function workspace(
  active = true,
  slideId = 'slide-1',
  extra: Partial<ComponentProps<typeof OfficePptEditor>> = {}
) {
  return (
    <OfficeViewActive.Provider value={active}>
      <OfficePptEditor
        session={session}
        slide={{ slideId, elements }}
        svg="<svg xmlns='http://www.w3.org/2000/svg'/>"
        label="第 1 页"
        onSelection={vi.fn()}
        selectionForElement={(element) => selection(element, slideId)}
        onAddAnnotation={vi.fn()}
        {...extra}
      />
    </OfficeViewActive.Provider>
  );
}
const object = (name = '标题') => screen.getByRole('button', { name: `选择 ${name}` });
const comment = (name = '标题') => screen.getByRole('button', { name: `给 ${name} 添加批注` });
const textEditor = (name = '标题') =>
  screen.getByRole('textbox', { name: `编辑 ${name}` }) as HTMLDivElement;
it('scales rendered SVG font sizes to the slide CSS width while editing', () => {
  const element = elements[0]!;
  const { container } = render(
    <OfficePptTextEditor
      element={element}
      svg={`<svg><g data-element="${element.elementId}"><text data-paragraph-index="0" data-line-height="1.2" data-indent="0"><tspan data-text-start="0" data-text-end="2" font-size="24.00" fill="#19344B">标题</tspan></text></g></svg>`}
      fontScale={1 / 9525}
      svgScale={1}
      style={{}}
      ariaLabel="编辑 标题"
      onInput={vi.fn()}
      onSelect={vi.fn()}
      onBlur={vi.fn()}
      onCompositionStart={vi.fn()}
      onCompositionEnd={vi.fn()}
      onKeyDown={vi.fn()}
    />
  );
  const runStyle = container
    .querySelector('[data-office-visual-line] > span')
    ?.getAttribute('style');
  expect(runStyle).toContain('font-size:24px');
  expect(runStyle).toContain('position:relative');
  expect(runStyle).toContain('top:0em');
  const paragraph = container.querySelector('[data-office-paragraph]') as HTMLElement;
  expect(paragraph.style.lineHeight).toBe('1.2');
});
it.each([0.5, 1])('preserves unitless fallback line height and bold at scale %s', (scale) => {
  const element: OfficeElement = {
    ...elements[0]!,
    paragraphs: [
      {
        ...elements[0]!.paragraphs[0]!,
        lineSpacing: 1.5,
        runs: [{ startScalar: 0, endScalar: 2, fontSizePt: 18, bold: true }]
      }
    ]
  };
  const { container } = render(
    <OfficePptTextEditor
      element={element}
      svg="<svg/>"
      fontScale={scale / 9525}
      svgScale={scale}
      style={{}}
      ariaLabel="编辑 标题"
      onInput={vi.fn()}
      onSelect={vi.fn()}
      onBlur={vi.fn()}
      onCompositionStart={vi.fn()}
      onCompositionEnd={vi.fn()}
      onKeyDown={vi.fn()}
    />
  );
  const paragraph = container.querySelector('[data-office-paragraph]') as HTMLElement;
  const run = container.querySelector('[data-office-visual-line] > span') as HTMLElement;
  expect(paragraph.style.lineHeight).toBe('1.5');
  expect(run.style.fontWeight).toBe('700');
  expect(Number.parseFloat(run.style.fontSize)).toBeCloseTo(24 * scale);
});
it('maps rendered superscript and subscript baselines to em offsets', () => {
  const text = 'ABC';
  const element: OfficeElement = {
    ...elements[0]!,
    text,
    paragraphs: [{ paragraphId: 'paragraph-0', text }]
  };
  const svg = `<svg><g data-element="${element.elementId}"><text data-paragraph-index="0" data-line-height="1.2" data-indent="0"><tspan data-text-start="0" data-text-end="1" font-size="24" fill="#19344B">A</tspan><tspan data-text-start="1" data-text-end="2" font-size="24" baseline-shift="30%" fill="#19344B">B</tspan><tspan data-text-start="2" data-text-end="3" font-size="24" baseline-shift="-25%" fill="#19344B">C</tspan></text></g></svg>`;
  const { container } = render(
    <OfficePptTextEditor
      element={element}
      svg={svg}
      fontScale={1 / 9525}
      svgScale={1}
      style={{}}
      ariaLabel="编辑 ABC"
      onInput={vi.fn()}
      onSelect={vi.fn()}
      onBlur={vi.fn()}
      onCompositionStart={vi.fn()}
      onCompositionEnd={vi.fn()}
      onKeyDown={vi.fn()}
    />
  );
  const tops = [...container.querySelectorAll('[data-office-visual-line] > span')].map(
    (span) => span.getAttribute('style')?.match(/top:([^;]+)/)?.[1]
  );
  expect(tops).toEqual(['0em', '-0.3em', '0.25em']);
});
it('preserves rendered visual lines without adding logical text or selection offsets', () => {
  const text = 'ABCD';
  const element: OfficeElement = {
    ...elements[0]!,
    text,
    paragraphs: [{ paragraphId: 'paragraph-0', text }]
  };
  const onInput = vi.fn();
  const onSelect = vi.fn();
  const { container } = render(
    <OfficePptTextEditor
      element={element}
      svg={`<svg><g data-element="${element.elementId}"><text data-paragraph-index="0"><tspan data-text-start="0" data-text-end="2">AB</tspan></text><text data-paragraph-index="0"><tspan data-text-start="2" data-text-end="4">CD</tspan></text></g></svg>`}
      fontScale={1 / 9525}
      svgScale={1}
      style={{}}
      ariaLabel="编辑 ABCD"
      onInput={onInput}
      onSelect={onSelect}
      onBlur={vi.fn()}
      onCompositionStart={vi.fn()}
      onCompositionEnd={vi.fn()}
      onKeyDown={vi.fn()}
    />
  );
  const editor = container.querySelector('[data-office-text-editor]') as HTMLDivElement;
  expect(editor.querySelectorAll('[data-office-visual-line]')).toHaveLength(2);
  fireEvent.input(editor);
  expect(onInput).toHaveBeenLastCalledWith(text);
  selectEditorText(editor, 1, 3);
  expect(onSelect).toHaveBeenLastCalledWith({ start: 1, end: 3, text: 'BC', fullText: text });
});
it.each([
  { anchor: 'center' as const, expected: 'safe center' },
  { anchor: 'bottom' as const, expected: 'safe flex-end' }
])('keeps overflowing $anchor text inside the editor viewport', ({ anchor, expected }) => {
  const element = { ...elements[0]!, textAnchor: anchor };
  render(
    workspace(true, 'slide-1', {
      slide: { slideId: 'slide-1', elements: [element, elements[1]!] }
    })
  );
  fireEvent.doubleClick(object());
  const editor = textEditor();
  expect(editor.style.justifyContent).toBe(expected);
  expect(editor.style.overflow).toBe('visible');
  expect(editor.firstElementChild?.getAttribute('style')).toContain('flex:0 0 auto');
});
function selectEditorText(input: HTMLDivElement, start: number, end: number) {
  selectOfficeTextRange(input, start, end);
  fireEvent.mouseUp(input);
}
function changeEditorText(input: HTMLDivElement, text: string) {
  input.textContent = text;
  fireEvent.input(input);
}
async function openComment() {
  fireEvent.click(comment());
  return screen.findByRole('region', { name: '文档批注' });
}
async function chooseToolbarMode(label: string) {
  fireEvent.click(screen.getByRole('button', { name: '工具栏切换' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: label }));
}
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('adapts tool groups to pane width without losing selection or narrow-pane insertion', async () => {
  let resizeToolbar: (width: number) => void = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(element: Element) {
        if (element.classList.contains('office-ppt-toolbar-shell')) {
          resizeToolbar = (width) =>
            this.callback(
              [{ target: element, contentRect: { width } } as ResizeObserverEntry],
              this as unknown as ResizeObserver
            );
        }
      }
      unobserve() {}
      disconnect() {}
    }
  );
  render(workspace());
  fireEvent.click(object('说明'));
  act(() => resizeToolbar(586));
  expect(screen.queryByRole('button', { name: '文本框更多选项' })).toBeNull();
  expect(screen.queryByRole('button', { name: '形状' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '幻灯片插入' }));
  expect(await screen.findByRole('button', { name: '文本框更多选项' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '形状' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '幻灯片插入' }));

  fireEvent.click(screen.getByRole('button', { name: '字体' }));
  act(() => resizeToolbar(1000));
  expect(screen.queryByRole('button', { name: '字体' })).toBeNull();
  const font = screen.getByRole('group', { name: '幻灯片字体工具' });
  expect(font.closest('.office-ppt-toolbar-shell')).toBeTruthy();
  fireEvent.click(within(font).getByRole('button', { name: '加粗' }));
  expect(session.apply).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.arrayContaining([
      expect.objectContaining({ type: 'setElementStyle', elementId: 'shape-1', bold: true })
    ]),
    undefined
  );
  expect(screen.getByRole('button', { name: '段落' })).toBeTruthy();
  act(() => resizeToolbar(1200));
  expect(screen.queryByRole('button', { name: '段落' })).toBeNull();
  expect(
    screen.getByRole('group', { name: '幻灯片段落工具' }).closest('.office-ppt-toolbar-shell')
  ).toBeTruthy();
  act(() => resizeToolbar(586));
  expect(screen.queryByRole('group', { name: '幻灯片字体工具' })).toBeNull();
  expect(screen.queryByRole('group', { name: '幻灯片段落工具' })).toBeNull();
  expect(screen.getByRole('button', { name: '字体' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '段落' })).toBeTruthy();
});

it('keeps font commands in the flyout and targets the selected object with the existing action', async () => {
  render(workspace());
  fireEvent.click(screen.getByRole('button', { name: '字体' }));
  let panel = await screen.findByRole('group', { name: '幻灯片字体工具' });
  expect((within(panel).getByRole('button', { name: '加粗' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect(
    (within(panel).getByRole('button', { name: '删除线' }) as HTMLButtonElement).disabled
  ).toBe(true);
  expect((within(panel).getByRole('button', { name: '上标' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect((within(panel).getByRole('button', { name: '下标' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect(within(panel).getByLabelText('增大字号 · 请先选中可编辑文字对象')).toBeTruthy();
  expect(within(panel).getByLabelText('减小字号 · 请先选中可编辑文字对象')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '字体' }));
  fireEvent.click(object('说明'));
  fireEvent.click(screen.getByRole('button', { name: '字体' }));
  panel = await screen.findByRole('group', { name: '幻灯片字体工具' });
  fireEvent.click(within(panel).getByRole('button', { name: '加粗' }));
  expect(session.apply).toHaveBeenCalledWith(
    expect.any(String),
    expect.arrayContaining([
      expect.objectContaining({ type: 'setElementStyle', elementId: 'shape-1', bold: true })
    ]),
    undefined
  );
});

it('sets the selected object font and resets it to the theme font', async () => {
  render(workspace());
  fireEvent.click(object('说明'));
  fireEvent.click(screen.getByRole('button', { name: '字体' }));
  const panel = await screen.findByRole('group', { name: '幻灯片字体工具' });
  await selectOption(within(panel).getByRole('combobox', { name: '幻灯片字体' }), '黑体');
  expect(session.apply).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.arrayContaining([
      expect.objectContaining({
        type: 'setElementStyle',
        elementId: 'shape-1',
        fontEa: '黑体',
        fontLatin: '黑体'
      })
    ]),
    undefined
  );
});

it('resets an explicit object font back to the theme font', async () => {
  render(
    workspace(true, 'slide-1', {
      slide: { slideId: 'slide-1', elements: [{ ...elements[0]!, fontEa: '宋体' }] }
    })
  );
  fireEvent.click(object('标题'));
  fireEvent.click(screen.getByRole('button', { name: '字体' }));
  const panel = await screen.findByRole('group', { name: '幻灯片字体工具' });
  await selectOption(within(panel).getByRole('combobox', { name: '幻灯片字体' }), '跟随当前主题');
  expect(session.apply).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.arrayContaining([
      expect.objectContaining({
        type: 'setElementStyle',
        elementId: 'shape-0',
        fontEa: '',
        fontLatin: ''
      })
    ]),
    undefined
  );
});

it('steps the selected object font size through the preset ladder', async () => {
  render(workspace());
  fireEvent.click(object('说明'));
  fireEvent.click(screen.getByRole('button', { name: '字体' }));
  const panel = await screen.findByRole('group', { name: '幻灯片字体工具' });
  fireEvent.click(within(panel).getByRole('button', { name: '增大字号' }));
  expect(session.apply).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.arrayContaining([
      expect.objectContaining({ type: 'setElementStyle', elementId: 'shape-1', fontSizePt: 20 })
    ]),
    undefined
  );
  fireEvent.click(within(panel).getByRole('button', { name: '减小字号' }));
  expect(session.apply).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.arrayContaining([
      expect.objectContaining({ type: 'setElementStyle', elementId: 'shape-1', fontSizePt: 16 })
    ]),
    undefined
  );
});

it('toggles strikethrough for the selected text shape and exposes its pressed state', async () => {
  const mounted = render(
    workspace(true, 'slide-1', {
      slide: { slideId: 'slide-1', elements: [{ ...elements[0]!, strike: false }] }
    })
  );
  fireEvent.click(object('标题'));
  fireEvent.click(screen.getByRole('button', { name: '字体' }));
  const panel = await screen.findByRole('group', { name: '幻灯片字体工具' });
  const strike = within(panel).getByRole('button', { name: '删除线' });
  expect(strike.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(strike);
  expect(session.apply).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.arrayContaining([
      expect.objectContaining({ type: 'setElementStyle', elementId: 'shape-0', strike: true })
    ]),
    undefined
  );
  mounted.rerender(
    workspace(true, 'slide-1', {
      slide: { slideId: 'slide-1', elements: [{ ...elements[0]!, strike: true }] }
    })
  );
  expect(within(panel).getByRole('button', { name: '删除线' }).getAttribute('aria-pressed')).toBe(
    'true'
  );
  fireEvent.click(within(panel).getByRole('button', { name: '删除线' }));
  expect(session.apply).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.arrayContaining([
      expect.objectContaining({ type: 'setElementStyle', elementId: 'shape-0', strike: false })
    ]),
    undefined
  );
});

it('toggles superscript and subscript on the selected text range and reflects its run style', async () => {
  const text = '输6666入文字';
  const firstRun = (baseline?: number) => ({
    startScalar: 1,
    endScalar: 2,
    ...(baseline === undefined ? {} : { baseline })
  });
  const selectedElement: OfficeElement = {
    ...elements[0]!,
    text,
    paragraphs: [
      {
        paragraphId: 'paragraph-0',
        text,
        runs: [{ startScalar: 0, endScalar: [...text].length }]
      }
    ]
  };
  const mounted = render(
    workspace(true, 'slide-1', {
      slide: { slideId: 'slide-1', elements: [selectedElement, elements[1]!] }
    })
  );
  fireEvent.doubleClick(object('标题'));
  const input = textEditor();
  selectEditorText(input, 1, 2);
  fireEvent.click(screen.getByRole('button', { name: '字体' }));
  const panel = await screen.findByRole('group', { name: '幻灯片字体工具' });
  const superscript = within(panel).getByRole('button', { name: '上标' });
  const subscript = within(panel).getByRole('button', { name: '下标' });
  expect(superscript.getAttribute('aria-pressed')).toBe('false');
  expect(subscript.getAttribute('aria-pressed')).toBe('false');
  expect((superscript as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(superscript);
  expect(session.apply).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.arrayContaining([
      expect.objectContaining({
        type: 'setTextRangeStyle',
        elementId: 'shape-0',
        range: { startScalar: 1, endScalar: 2 },
        expectedText: '6',
        baseline: 30000
      })
    ]),
    undefined
  );

  const rerenderWithBaseline = (baseline?: number) =>
    mounted.rerender(
      workspace(true, 'slide-1', {
        slide: {
          slideId: 'slide-1',
          elements: [
            {
              ...selectedElement,
              paragraphs: [
                {
                  paragraphId: 'paragraph-0',
                  text,
                  runs: [
                    { startScalar: 0, endScalar: 1 },
                    firstRun(baseline),
                    { startScalar: 2, endScalar: [...text].length }
                  ]
                }
              ]
            },
            elements[1]!
          ]
        }
      })
    );
  rerenderWithBaseline(30000);
  expect(within(panel).getByRole('button', { name: '上标' }).getAttribute('aria-pressed')).toBe(
    'true'
  );
  expect(within(panel).getByRole('button', { name: '下标' }).getAttribute('aria-pressed')).toBe(
    'false'
  );
  fireEvent.click(within(panel).getByRole('button', { name: '下标' }));
  expect(session.apply).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.arrayContaining([
      expect.objectContaining({
        type: 'setTextRangeStyle',
        elementId: 'shape-0',
        range: { startScalar: 1, endScalar: 2 },
        expectedText: '6',
        baseline: -25000
      })
    ]),
    undefined
  );

  rerenderWithBaseline(-25000);
  expect(within(panel).getByRole('button', { name: '下标' }).getAttribute('aria-pressed')).toBe(
    'true'
  );
  fireEvent.click(within(panel).getByRole('button', { name: '下标' }));
  expect(session.apply).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.arrayContaining([
      expect.objectContaining({
        type: 'setTextRangeStyle',
        elementId: 'shape-0',
        range: { startScalar: 1, endScalar: 2 },
        expectedText: '6',
        baseline: 0
      })
    ]),
    undefined
  );
});

it('keeps paragraph actions bound to selection and dismisses their flyout when collapsing the toolbar', async () => {
  render(workspace());
  fireEvent.click(screen.getByRole('button', { name: '段落' }));
  let panel = await screen.findByRole('group', { name: '幻灯片段落工具' });
  expect(
    (within(panel).getByRole('button', { name: '居中对齐' }) as HTMLButtonElement).disabled
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '段落' }));
  fireEvent.click(object('说明'));
  fireEvent.click(screen.getByRole('button', { name: '段落' }));
  panel = await screen.findByRole('group', { name: '幻灯片段落工具' });
  fireEvent.click(within(panel).getByRole('button', { name: '居中对齐' }));
  expect(session.apply).toHaveBeenCalledWith(
    expect.any(String),
    expect.arrayContaining([
      expect.objectContaining({ type: 'setElementStyle', elementId: 'shape-1', align: 'center' })
    ]),
    undefined
  );
  await chooseToolbarMode('隐藏工具栏');
  await waitFor(() => expect(screen.queryByRole('group', { name: '幻灯片段落工具' })).toBeNull());
});

it('allows keyboard browsing of shapes without editing and closes nested catalogs on toolbar collapse', async () => {
  render(workspace());
  fireEvent.click(screen.getByRole('button', { name: '幻灯片插入' }));
  const triggers = await screen.findAllByRole('button', { name: '形状' });
  fireEvent.click(triggers[triggers.length - 1]!);
  const catalog = await screen.findByRole('region', { name: '形状库' });
  const first = within(catalog).getByLabelText('直线 · 此功能暂未接入');
  first.focus();
  fireEvent.keyDown(first, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(
    within(catalog).getByLabelText('单箭头直线 · 此功能暂未接入')
  );
  expect(session.apply).not.toHaveBeenCalled();
  await chooseToolbarMode('隐藏工具栏');
  await waitFor(() => expect(screen.queryByRole('region', { name: '形状库' })).toBeNull());
});

it('reuses horizontal text insertion from the split menu and keeps table browsing read-only', async () => {
  render(workspace());
  fireEvent.click(screen.getByRole('button', { name: '文本框更多选项' }));
  const directions = await screen.findByRole('group', { name: '文本框方向' });
  expect(
    (within(directions).getByRole('button', { name: '竖排文本框' }) as HTMLButtonElement).disabled
  ).toBe(true);
  fireEvent.click(within(directions).getByRole('button', { name: '横排文本框' }));
  expect(session.apply).toHaveBeenCalledWith(
    expect.any(String),
    expect.arrayContaining([
      expect.objectContaining({ type: 'insertTextBox', slideId: 'slide-1', text: '输入文字' })
    ])
  );
  vi.mocked(session.apply).mockClear();
  fireEvent.click(screen.getByRole('tab', { name: '插入' }));
  fireEvent.click(screen.getByRole('button', { name: '表格' }));
  const grid = await screen.findByRole('group', { name: '表格大小预览' });
  const first = within(grid).getByLabelText('1 列 1 行 · 此功能暂未接入');
  fireEvent.focus(first);
  fireEvent.keyDown(first, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(within(grid).getByLabelText('1 列 2 行 · 此功能暂未接入'));
  expect(session.apply).not.toHaveBeenCalled();
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '表格' }).getAttribute('aria-expanded')).toBe('false')
  );
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '表格' }));
});

it('shows new comments in the object toolbar only after selection and hides them while editing text', async () => {
  render(workspace());
  expect(screen.queryByRole('button', { name: '给 标题 添加批注' })).toBeNull();
  fireEvent.click(object());
  expect(comment().closest('.office-ppt-object')).toBeNull();
  fireEvent.doubleClick(object());
  expect(screen.getByRole('textbox', { name: '编辑 标题' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '给 标题 添加批注' })).toBeNull();
  fireEvent.keyDown(screen.getByRole('textbox', { name: '编辑 标题' }), { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(object()));
  expect(comment()).toBeTruthy();
});

it('retains separate drafts through deselection, other objects, slides and hidden document tabs', async () => {
  const mounted = render(workspace());
  fireEvent.click(object());
  let panel = await openComment();
  fireEvent.change(within(panel).getByRole('textbox'), { target: { value: '精简标题，保留数字' } });
  fireEvent.click(object('说明'));
  await waitFor(() => expect(screen.queryByRole('region', { name: '文档批注' })).toBeNull());
  fireEvent.click(comment('说明'));
  panel = await screen.findByRole('region', { name: '文档批注' });
  expect((within(panel).getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
  fireEvent.change(within(panel).getByRole('textbox'), { target: { value: '缩短说明' } });
  fireEvent.click(screen.getByRole('img', { name: '第 1 页' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: '文档批注' })).toBeNull());
  fireEvent.click(object());
  panel = await openComment();
  expect((within(panel).getByRole('textbox') as HTMLTextAreaElement).value).toBe(
    '精简标题，保留数字'
  );
  mounted.rerender(workspace(true, 'slide-2'));
  await waitFor(() => expect(screen.queryByRole('region', { name: '文档批注' })).toBeNull());
  mounted.rerender(workspace());
  fireEvent.click(object());
  panel = await openComment();
  expect((within(panel).getByRole('textbox') as HTMLTextAreaElement).value).toBe(
    '精简标题，保留数字'
  );
  mounted.rerender(workspace(false));
  await waitFor(() => expect(screen.queryByRole('region', { name: '文档批注' })).toBeNull());
  mounted.rerender(workspace());
  panel = await openComment();
  expect((within(panel).getByRole('textbox') as HTMLTextAreaElement).value).toBe(
    '精简标题，保留数字'
  );
  fireEvent.keyDown(within(panel).getByRole('textbox'), { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(object()));
});

it('opens object comments from keyboard without moving the shape or interrupting IME', async () => {
  const add = vi.fn();
  render(workspace(true, 'slide-1', { onAddAnnotation: add }));
  fireEvent.click(object());
  fireEvent.keyDown(object(), {
    key: 'm',
    code: 'KeyM',
    ctrlKey: true,
    altKey: true,
    isComposing: true
  });
  expect(screen.queryByRole('region', { name: '文档批注' })).toBeNull();
  fireEvent.keyDown(object(), { key: 'm', code: 'KeyM', ctrlKey: true, altKey: true });
  let panel = await screen.findByRole('region', { name: '文档批注' });
  fireEvent.change(within(panel).getByRole('textbox'), { target: { value: '对象批注' } });
  fireEvent.keyDown(within(panel).getByRole('textbox'), { key: 'Enter', ctrlKey: true });
  expect(add).toHaveBeenCalledWith(selection(elements[0]), '对象批注');
  fireEvent.keyDown(within(panel).getByRole('textbox'), { key: 'Escape' });
  fireEvent.keyDown(object(), { key: 'å', code: 'KeyA', metaKey: true, altKey: true });
  panel = await screen.findByRole('region', { name: '文档批注' });
  expect((within(panel).getByRole('textbox') as HTMLTextAreaElement).value).toBe('对象批注');
  expect(session.apply).not.toHaveBeenCalled();
});

it('opens an existing marker on the correct object and keeps reference focus in the conversation', async () => {
  const note = {
    id: 'server-note',
    selection: selection(elements[1]),
    text: '原有批注',
    status: 'open' as const,
    createdAt: 't',
    updatedAt: 't'
  };
  render(
    <>
      <textarea aria-label="消息输入" />
      {workspace(true, 'slide-1', {
        annotations: [note],
        onReferenceSelection: () => screen.getByRole('textbox', { name: '消息输入' }).focus()
      })}
    </>
  );
  fireEvent.click(screen.getByRole('button', { name: '批注 说明 1 条' }));
  const panel = await screen.findByRole('region', { name: '文档批注' });
  expect(object('说明').getAttribute('aria-pressed')).toBe('true');
  expect(within(panel).getByText('原有批注')).toBeTruthy();
  fireEvent.click(within(panel).getByRole('button', { name: '添加到对话' }));
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '消息输入' }))
  );
});

it('does not label the last object as a comment for the entire multi-selection', () => {
  render(workspace());
  fireEvent.click(object());
  fireEvent.click(object('说明'), { ctrlKey: true });
  expect(screen.queryByRole('button', { name: /添加批注/ })).toBeNull();
  expect(screen.getByText('已选 2 个对象')).toBeTruthy();
});

function canvas() {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(node: Element) {
        if (node.classList.contains('office-ppt-edit-frame'))
          this.callback(
            [{ contentRect: { width: 960, height: 540 } } as ResizeObserverEntry],
            this as unknown as ResizeObserver
          );
      }
      unobserve() {}
      disconnect() {}
    }
  );
}
function pointer(node: HTMLElement, type: string, x: number, y: number) {
  fireEvent(
    node,
    Object.assign(
      new MouseEvent(type, {
        bubbles: true,
        button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
        clientX: x,
        clientY: y
      }),
      { pointerId: 7 }
    )
  );
}
function capture(node: HTMLElement) {
  node.setPointerCapture = vi.fn();
  node.hasPointerCapture = vi.fn(() => true);
  node.releasePointerCapture = vi.fn();
}
function selectBoth() {
  fireEvent.click(object());
  fireEvent.click(object('说明'), { ctrlKey: true });
}
it('moves the entire selection with one atomic keyboard operation and ignores modified navigation', () => {
  render(workspace());
  selectBoth();
  fireEvent.keyDown(object('说明'), { key: 'ArrowRight', shiftKey: true });
  expect(session.apply).toHaveBeenCalledTimes(1);
  expect(vi.mocked(session.apply).mock.calls[0]![1]).toEqual(
    elements.map((item) => ({
      type: 'setTransform',
      elementId: item.elementId,
      xEmu: item.xEmu! + 95250,
      yEmu: item.yEmu,
      cxEmu: item.cxEmu,
      cyEmu: item.cyEmu
    }))
  );
  fireEvent.keyDown(object('说明'), { key: 'ArrowLeft', ctrlKey: true });
  expect(session.apply).toHaveBeenCalledTimes(1);
});
it('previews and commits a group drag once without collapsing the selection on the trailing click', () => {
  canvas();
  render(workspace());
  selectBoth();
  const target = object();
  capture(target);
  const before = object('说明').parentElement!.style.left;
  pointer(target, 'pointerdown', 100, 100);
  pointer(target, 'pointermove', 120, 110);
  expect(object('说明').getAttribute('aria-pressed')).toBe('true');
  expect(object('说明').parentElement!.style.left).not.toBe(before);
  expect(session.apply).not.toHaveBeenCalled();
  pointer(target, 'pointerup', 120, 110);
  fireEvent.click(target);
  expect(object('说明').getAttribute('aria-pressed')).toBe('true');
  expect(session.apply).toHaveBeenCalledTimes(1);
  expect(vi.mocked(session.apply).mock.calls[0]![1]).toEqual(
    elements.map((item) => ({
      type: 'setTransform',
      elementId: item.elementId,
      xEmu: item.xEmu! + 20 * 9525,
      yEmu: item.yEmu! + 10 * 9525,
      cxEmu: item.cxEmu,
      cyEmu: item.cyEmu
    }))
  );
});
it('commits the pointer release position after a rapid long drag without a final move event', () => {
  canvas();
  render(workspace());
  const target = object();
  capture(target);
  pointer(target, 'pointerdown', 100, 100);
  pointer(target, 'pointermove', 120, 110);
  pointer(target, 'pointermove', 180, 140);
  pointer(target, 'pointermove', 260, 190);
  // Browsers can deliver pointerup at the final location without a matching
  // pointermove at that exact point when events are coalesced during a fast drag.
  pointer(target, 'pointerup', 400, 350);
  expect(session.apply).toHaveBeenCalledTimes(1);
  expect(vi.mocked(session.apply).mock.calls[0]![1]).toEqual([
    {
      type: 'setTransform',
      elementId: elements[0]!.elementId,
      xEmu: elements[0]!.xEmu! + 300 * 9525,
      yEmu: elements[0]!.yEmu! + 250 * 9525,
      cxEmu: elements[0]!.cxEmu,
      cyEmu: elements[0]!.cyEmu
    }
  ]);
});
it('keeps the original SVG base when another drag starts before the refresh', () => {
  canvas();
  vi.mocked(session.apply).mockResolvedValue(true);
  const mounted = render(
    workspace(true, 'slide-1', {
      svg: "<svg xmlns='http://www.w3.org/2000/svg'><g data-element='shape-0'><text>标题</text></g><g data-element='shape-1'><text>说明</text></g></svg>"
    })
  );
  const target = object();
  capture(target);
  pointer(target, 'pointerdown', 100, 100);
  pointer(target, 'pointermove', 120, 110);
  pointer(target, 'pointerup', 120, 110);
  pointer(target, 'pointerdown', 120, 110);
  pointer(target, 'pointermove', 150, 135);
  pointer(target, 'pointerup', 150, 135);

  expect(session.apply).toHaveBeenCalledTimes(2);
  expect(vi.mocked(session.apply).mock.calls[1]![1]).toEqual([
    {
      type: 'setTransform',
      elementId: 'shape-0',
      xEmu: elements[0]!.xEmu! + 50 * 9525,
      yEmu: elements[0]!.yEmu! + 35 * 9525,
      cxEmu: elements[0]!.cxEmu,
      cyEmu: elements[0]!.cyEmu
    }
  ]);
  const slideImage = mounted.container.querySelector<HTMLImageElement>('.office-preview-slide')!;
  const svg = decodeURIComponent(slideImage.src.slice(slideImage.src.indexOf(',') + 1));
  const rendered = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const original = elements[0]!;
  expect(rendered.querySelector('[data-element="shape-0"]')?.getAttribute('transform')).toBe(
    `translate(${(original.xEmu! + 50 * 9525) / 9525} ${(original.yEmu! + 35 * 9525) / 9525}) scale(1 1) translate(${-original.xEmu! / 9525} ${-original.yEmu! / 9525})`
  );
});
it('keeps the newer drag in place when an earlier server refresh arrives', async () => {
  canvas();
  const pendingDecodes: { src: string; resolve: () => void }[] = [];
  vi.stubGlobal(
    'Image',
    class {
      onload: (() => void) | null = null;
      src = '';
      decode = () =>
        new Promise<void>((resolve) => pendingDecodes.push({ src: this.src, resolve }));
    }
  );
  vi.mocked(session.apply).mockResolvedValue(true);
  const sourceSvg =
    "<svg xmlns='http://www.w3.org/2000/svg'><g data-element='shape-0'><text>标题</text></g><g data-element='shape-1'><text>说明</text></g></svg>";
  const mounted = render(workspace(true, 'slide-1', { svg: sourceSvg }));
  const target = object();
  capture(target);
  pointer(target, 'pointerdown', 100, 100);
  pointer(target, 'pointermove', 120, 110);
  pointer(target, 'pointerup', 120, 110);
  pointer(target, 'pointerdown', 120, 110);
  pointer(target, 'pointermove', 150, 135);
  pointer(target, 'pointerup', 150, 135);
  const slideImage = mounted.container.querySelector<HTMLImageElement>('.office-preview-slide')!;
  const latestLocalFrame = slideImage.src;
  expect(session.apply).toHaveBeenCalledTimes(2);

  const firstCommit = elements.map((item) => ({
    ...item,
    xEmu: item.xEmu! + 20 * 9525,
    yEmu: item.yEmu! + 10 * 9525
  }));
  const firstCommitSession = {
    ...session,
    document: { ...session.document, version: 2, digest: 'v2' }
  } as OfficeSession;
  mounted.rerender(
    workspace(true, 'slide-1', {
      session: firstCommitSession,
      slide: { slideId: 'slide-1', elements: firstCommit },
      svg: "<svg xmlns='http://www.w3.org/2000/svg' data-revision='2'><g data-element='shape-0'><text>标题</text></g><g data-element='shape-1'><text>说明</text></g></svg>"
    })
  );
  // Revision 2 contains the first move; the second move must remain overlaid
  // while its own commit and SVG render are still pending.
  expect(slideImage.src).toBe(latestLocalFrame);
  const latestDecode = pendingDecodes.at(-1)!;
  await act(async () => {
    latestDecode.resolve();
    await Promise.resolve();
  });
  expect(slideImage.src).toBe(latestDecode.src);
  const rendered = new DOMParser().parseFromString(
    decodeURIComponent(slideImage.src.slice(slideImage.src.indexOf(',') + 1)),
    'image/svg+xml'
  );
  const origin = elements[0]!;
  const first = firstCommit[0]!;
  expect(rendered.querySelector('[data-element="shape-0"]')?.getAttribute('transform')).toBe(
    `translate(${(origin.xEmu! + 50 * 9525) / 9525} ${(origin.yEmu! + 35 * 9525) / 9525}) scale(1 1) translate(${-first.xEmu! / 9525} ${-first.yEmu! / 9525})`
  );
});
it('holds the committed drag position and ignores an obsolete decoded render', async () => {
  canvas();
  const pendingDecodes: { src: string; resolve: () => void }[] = [];
  vi.stubGlobal(
    'Image',
    class {
      onload: (() => void) | null = null;
      src = '';
      decode = () =>
        new Promise<void>((resolve) => pendingDecodes.push({ src: this.src, resolve }));
    }
  );
  vi.mocked(session.apply).mockResolvedValue(true);
  const mounted = render(
    workspace(true, 'slide-1', {
      svg: "<svg xmlns='http://www.w3.org/2000/svg'><g data-element='shape-0'><text>标题</text></g><g data-element='shape-1'><text>说明</text></g></svg>"
    })
  );
  selectBoth();
  const target = object();
  capture(target);
  const slideImage = mounted.container.querySelector<HTMLImageElement>('.office-preview-slide')!;
  const before = object('说明').parentElement!.style.left;
  pointer(target, 'pointerdown', 100, 100);
  pointer(target, 'pointermove', 120, 110);
  pointer(target, 'pointerup', 120, 110);
  expect(session.apply).toHaveBeenCalledTimes(1);
  const releasedFrame = slideImage.getAttribute('src');
  expect(decodeURIComponent(releasedFrame!)).toContain('translate(');
  // The transaction round-trip has not refreshed the document yet: without the
  // optimistic hold the whole group snaps back to its pre-drag position (#95).
  expect(object('说明').parentElement!.style.left).not.toBe(before);
  const moved = elements.map((item) => ({
    ...item,
    xEmu: item.xEmu! + 20 * 9525,
    yEmu: item.yEmu! + 10 * 9525
  }));
  mounted.rerender(
    workspace(true, 'slide-1', {
      svg: "<svg xmlns='http://www.w3.org/2000/svg' data-revision='2'><g data-element='shape-0'><text>标题</text></g><g data-element='shape-1'><text>说明</text></g></svg>",
      slide: { slideId: 'slide-1', elements: moved }
    })
  );
  expect(object('说明').parentElement!.style.left).not.toBe(before);
  // Keep the just-released visual while the authoritative bitmap decodes. The
  // first-render bitmap contains the old text position and must never return.
  expect(slideImage.getAttribute('src')).toBe(releasedFrame);
  const obsoleteDecode = pendingDecodes[0]!;
  mounted.rerender(
    workspace(true, 'slide-1', {
      svg: "<svg xmlns='http://www.w3.org/2000/svg' data-revision='3'><g data-element='shape-0'><text>标题</text></g><g data-element='shape-1'><text>说明</text></g></svg>",
      slide: { slideId: 'slide-1', elements: moved }
    })
  );
  const latestDecode = pendingDecodes.at(-1)!;
  await act(async () => {
    obsoleteDecode.resolve();
    await Promise.resolve();
  });
  // A slower decode from revision 2 must not replace the still-pending latest
  // revision 3 or release the optimistic position early.
  expect(slideImage.getAttribute('src')).toBe(releasedFrame);
  await act(async () => {
    latestDecode.resolve();
    await Promise.resolve();
  });
  expect(slideImage.getAttribute('src')).toBe(latestDecode.src);
});
it('drops the optimistic hold when the transaction fails', async () => {
  canvas();
  vi.mocked(session.apply).mockResolvedValue(false);
  render(workspace());
  fireEvent.click(object('说明'));
  const target = object('说明');
  capture(target);
  const before = target.parentElement!.style.left;
  pointer(target, 'pointerdown', 100, 100);
  pointer(target, 'pointermove', 120, 110);
  pointer(target, 'pointerup', 120, 110);
  expect(target.parentElement!.style.left).not.toBe(before);
  await waitFor(() => expect(target.parentElement!.style.left).toBe(before));
});
it.each(['escape', 'hidden', 'page', 'version', 'pointercancel', 'lostpointercapture'])(
  'cancels a pending drag on %s without saving any object',
  (reason) => {
    canvas();
    const mounted = render(workspace());
    selectBoth();
    const target = object();
    capture(target);
    pointer(target, 'pointerdown', 100, 100);
    pointer(target, 'pointermove', 120, 110);
    if (reason === 'escape') fireEvent.keyDown(target, { key: 'Escape' });
    else if (reason === 'hidden') mounted.rerender(workspace(false));
    else if (reason === 'page') mounted.rerender(workspace(true, 'slide-2'));
    else if (reason === 'version')
      mounted.rerender(
        workspace(true, 'slide-1', {
          session: { ...session, document: { ...session.document!, version: 2, digest: 'v2' } }
        })
      );
    else pointer(target, reason, 120, 110);
    pointer(target, 'pointerup', 120, 110);
    expect(session.apply).not.toHaveBeenCalled();
    if (reason === 'escape') expect(object('说明').getAttribute('aria-pressed')).toBe('true');
  }
);
it('does not save pointer jitter or a resize handle click', () => {
  canvas();
  render(workspace());
  fireEvent.click(object());
  const target = object();
  capture(target);
  pointer(target, 'pointerdown', 100, 100);
  pointer(target, 'pointermove', 101, 101);
  pointer(target, 'pointerup', 101, 101);
  const handle = screen.getByRole('slider', { name: '调整 标题 se 尺寸' });
  capture(handle);
  pointer(handle, 'pointerdown', 100, 100);
  pointer(handle, 'pointerup', 100, 100);
  expect(session.apply).not.toHaveBeenCalled();
});

it('keeps IME candidates out of autosave and leaves confirmation keys to the input method', () => {
  vi.useFakeTimers();
  render(workspace());
  fireEvent.doubleClick(object());
  const input = textEditor();
  fireEvent.compositionStart(input);
  changeEditorText(input, '标题zhong');
  act(() => vi.advanceTimersByTime(700));
  expect(session.apply).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Escape' });
  fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true, isComposing: true });
  expect(screen.getByRole('textbox', { name: '编辑 标题' })).toBe(input);
  changeEditorText(input, '标题中文');
  fireEvent.compositionEnd(input, { data: '中文' });
  changeEditorText(input, '标题中文');
  act(() => vi.advanceTimersByTime(500));
  expect(session.apply).toHaveBeenCalledTimes(1);
  expect(vi.mocked(session.apply).mock.calls[0][2]).toBe('标题中文');
});

it.each(['blur-first', 'end-first'])(
  'saves the final composition once when leaving text (%s)',
  (order) => {
    vi.useFakeTimers();
    render(workspace());
    fireEvent.doubleClick(object());
    const input = textEditor();
    fireEvent.compositionStart(input);
    changeEditorText(input, '标题zhong');
    if (order === 'blur-first') {
      fireEvent.blur(input);
      expect(session.apply).not.toHaveBeenCalled();
      expect(screen.getByRole('textbox', { name: '编辑 标题' })).toBe(input);
    }
    changeEditorText(input, '标题中文');
    fireEvent.compositionEnd(input, { data: '中文' });
    if (order === 'end-first') fireEvent.blur(input);
    act(() => vi.advanceTimersByTime(700));
    expect(session.apply).toHaveBeenCalledTimes(1);
    expect(vi.mocked(session.apply).mock.calls[0][2]).toBe('标题中文');
    expect(screen.queryByRole('textbox', { name: '编辑 标题' })).toBeNull();
  }
);

it('flushes confirmed typing before composition and never saves a canceled candidate', () => {
  vi.useFakeTimers();
  render(workspace());
  fireEvent.doubleClick(object());
  const input = textEditor();
  changeEditorText(input, '标题 OK');
  fireEvent.compositionStart(input);
  expect(session.apply).toHaveBeenCalledTimes(1);
  expect(vi.mocked(session.apply).mock.calls[0][2]).toBe('标题 OK');
  changeEditorText(input, '标题 OKzhong');
  act(() => vi.advanceTimersByTime(700));
  expect(session.apply).toHaveBeenCalledTimes(1);
  changeEditorText(input, '标题 OK');
  fireEvent.compositionEnd(input, { data: '' });
  fireEvent.blur(input);
  act(() => vi.advanceTimersByTime(700));
  expect(session.apply).toHaveBeenCalledTimes(1);
});

it('annotates the selected text instead of the entire text box and restores its selection', async () => {
  const add = vi.fn();
  render(workspace(true, 'slide-1', { onAddAnnotation: add }));
  fireEvent.doubleClick(object());
  const input = textEditor();
  selectEditorText(input, 0, 1);
  expect(comment()).toBeTruthy();
  fireEvent.keyDown(input, { key: 'm', code: 'KeyM', ctrlKey: true, altKey: true });
  const panel = await screen.findByRole('region', { name: '文档批注' });
  fireEvent.change(within(panel).getByRole('textbox'), { target: { value: '只改这个字' } });
  fireEvent.keyDown(within(panel).getByRole('textbox'), { key: 'Enter', ctrlKey: true });
  expect(add).toHaveBeenCalledWith(
    expect.objectContaining({
      elementId: 'shape-0',
      startCharacter: 0,
      endCharacter: 1,
      label: expect.stringContaining('标')
    }),
    '只改这个字'
  );
  fireEvent.keyDown(within(panel).getByRole('textbox'), { key: 'Escape' });
  await waitFor(() => {
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '编辑 标题' }));
    expect(document.getSelection()?.toString()).toBe('标');
  });
});
it('references a saved exact text range and does not widen an unsaved selection to the whole object', async () => {
  const reference = vi.fn();
  vi.mocked(session.prepareAgentReference).mockResolvedValueOnce({
    ...session.document!,
    result: { inspect: { slides: [{ slideId: 'slide-1', elements }] } }
  });
  render(workspace(true, 'slide-1', { onReferenceSelection: reference }));
  fireEvent.doubleClick(object());
  const input = textEditor();
  selectEditorText(input, 1, 2);
  fireEvent.click(screen.getByRole('button', { name: '引用选中文字' }));
  await waitFor(() =>
    expect(reference).toHaveBeenCalledWith(
      expect.objectContaining({ startCharacter: 1, endCharacter: 2, elementId: 'shape-0' })
    )
  );
  fireEvent.click(screen.getByRole('button', { name: '字体' }));
  await screen.findByRole('group', { name: '幻灯片字体工具' });
  expect((screen.getByRole('button', { name: '加粗' }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '加粗' }));
  expect(session.apply).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.arrayContaining([
      expect.objectContaining({
        type: 'setTextRangeStyle',
        elementId: 'shape-0',
        range: { startScalar: 1, endScalar: 2 },
        expectedText: '题',
        bold: true
      })
    ]),
    undefined
  );
  fireEvent.click(screen.getByRole('button', { name: '字体' }));
  reference.mockClear();
  changeEditorText(input, '新标题');
  selectEditorText(input, 0, 1);
  expect(screen.queryByRole('button', { name: '引用选中文字' })).toBeNull();
  expect((screen.getByRole('button', { name: '引用对象' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect(reference).not.toHaveBeenCalled();
});
it('restores a scalar selection after an emoji and repeated focus navigation', async () => {
  const text = 'A😀重点尾';
  const selected = { ...elements[0], text, paragraphs: [{ paragraphId: 'p1', text }] };
  const target = { ...selection(selected), startCharacter: 2, endCharacter: 4 };
  const extra = {
    slide: { slideId: 'slide-1', elements: [selected] },
    focusRequest: { id: 'first', selection: target }
  };
  const mounted = render(workspace(true, 'slide-1', extra));
  const input = textEditor();
  await waitFor(() => expect(document.getSelection()?.toString()).toBe('重点'));
  selectEditorText(input, 0, 0);
  mounted.rerender(
    workspace(true, 'slide-1', { ...extra, focusRequest: { id: 'again', selection: target } })
  );
  await waitFor(() => expect(document.getSelection()?.toString()).toBe('重点'));
});

it('restores the selected toolbar mode and keeps compact formatting bound to the selected object', async () => {
  render(workspace());
  fireEvent.click(object('说明'));
  fireEvent.click(screen.getByRole('tab', { name: '插入' }));
  await chooseToolbarMode('简约工具栏');
  expect(screen.queryByRole('tablist', { name: 'PPT 工具栏' })).toBeNull();
  expect(screen.getByRole('toolbar', { name: 'PPT 简约工具栏' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '更多字体格式' }));
  const formatting = await screen.findByRole('group', { name: '更多字体格式' });
  fireEvent.click(within(formatting).getByRole('button', { name: '斜体' }));
  expect(session.apply).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.arrayContaining([
      expect.objectContaining({ type: 'setElementStyle', elementId: 'shape-1', italic: true })
    ]),
    undefined
  );
  const moreFonts = screen.getByRole('button', { name: '更多字体格式' });
  fireEvent.keyDown(within(formatting).getByRole('button', { name: '斜体' }), { key: 'Escape' });
  expect(moreFonts.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(moreFonts);
  fireEvent.click(moreFonts);
  vi.mocked(session.apply).mockClear();
  await chooseToolbarMode('隐藏工具栏');
  expect(screen.queryByRole('toolbar', { name: 'PPT 简约工具栏' })).toBeNull();
  expect(screen.queryByRole('group', { name: '更多字体格式' })).toBeNull();
  expect(screen.queryByRole('button', { name: '工具栏切换' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '展开幻灯片工具栏' }));
  expect(screen.getByRole('toolbar', { name: 'PPT 简约工具栏' })).toBeTruthy();
  expect(screen.queryByRole('group', { name: '更多字体格式' })).toBeNull();
  await chooseToolbarMode('专业工具栏');
  expect(screen.getByRole('tab', { name: '插入' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.queryByRole('toolbar', { name: 'PPT 简约工具栏' })).toBeNull();
  expect(session.apply).not.toHaveBeenCalled();
});

it('moves compact paragraph tools between the bar and overflow without duplicating or changing the target', async () => {
  let resizeToolbar: (width: number) => void = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(element: Element) {
        if (element.classList.contains('office-ppt-toolbar-shell'))
          resizeToolbar = (width) =>
            this.callback(
              [{ target: element, contentRect: { width } } as ResizeObserverEntry],
              this as unknown as ResizeObserver
            );
      }
      unobserve() {}
      disconnect() {}
    }
  );
  render(workspace());
  fireEvent.click(object('说明'));
  await chooseToolbarMode('简约工具栏');
  act(() => resizeToolbar(1207));
  const toolbar = screen.getByRole('toolbar', { name: 'PPT 简约工具栏' });
  expect(within(toolbar).getByRole('group', { name: '幻灯片段落工具' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '水平对齐' }));
  const align = await screen.findByRole('group', { name: '水平对齐选项' });
  fireEvent.click(within(align).getByRole('button', { name: '居中对齐' }));
  expect(session.apply).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.arrayContaining([
      expect.objectContaining({ type: 'setElementStyle', elementId: 'shape-1', align: 'center' })
    ]),
    undefined
  );
  fireEvent.keyDown(within(align).getByRole('button', { name: '居中对齐' }), { key: 'Escape' });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '水平对齐' }));
  vi.mocked(session.apply).mockClear();
  act(() => resizeToolbar(586));
  expect(within(toolbar).queryByRole('group', { name: '幻灯片段落工具' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '更多幻灯片工具' }));
  const more = await screen.findByRole('group', { name: '更多幻灯片工具' });
  expect(within(more).getByRole('group', { name: '幻灯片段落工具' })).toBeTruthy();
  act(() => resizeToolbar(1207));
  expect(within(more).queryByRole('group', { name: '幻灯片段落工具' })).toBeNull();
  expect(screen.getAllByRole('group', { name: '幻灯片段落工具' })).toHaveLength(1);
  expect(within(more).getByRole('button', { name: '分栏' })).toBeTruthy();
  expect(session.apply).not.toHaveBeenCalled();
});
