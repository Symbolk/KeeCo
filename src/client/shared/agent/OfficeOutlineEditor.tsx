import { Button, Input, Modal, Select } from '@keeco/components/basic';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { createOfficeSlideRenderer } from './OfficeSlideThumbnails';
import { OfficeTemplatePreview } from './OfficeTemplatePreview';
import type { OfficeGeneration, OfficeGenerationPage } from './officeGeneration';
import type { OfficeSession } from './useOfficeSession';
import { officeSlideLayoutLabels } from './OfficePptAdvancedTools';

type PageDraft = Pick<
  OfficeGenerationPage,
  'title' | 'purpose' | 'layout' | 'templateSlideId' | 'templateSheetId'
> & {
  originalIndex?: number;
};
const pageDraft = (page: OfficeGenerationPage, originalIndex: number): PageDraft => ({
  originalIndex,
  title: page.title,
  purpose: page.purpose,
  layout: page.layout,
  templateSlideId: page.templateSlideId,
  templateSheetId: page.templateSheetId
});

export function OfficeOutlineEditor({
  session,
  generation,
  onClose
}: {
  session: OfficeSession;
  generation: OfficeGeneration;
  onClose: () => void;
}) {
  const [initial] = useState(generation);
  const [title, setTitle] = useState(initial.title);
  const [pages, setPages] = useState<PageDraft[]>(initial.pages.map(pageDraft));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const slides = session.document?.result?.inspect?.slides ?? [];
  const sheets = session.document?.result?.inspect?.sheets ?? [];
  const layouts = session.capabilities?.layouts ?? [];
  const renderSlide = useMemo(
    () => createOfficeSlideRenderer(session.document),
    [session.document]
  );
  const update = (index: number, change: Partial<PageDraft>) =>
    setPages((items) =>
      items.map((item, position) => (position === index ? { ...item, ...change } : item))
    );
  const save = async () => {
    if (
      !title.trim() ||
      !pages.length ||
      pages.some((page) => !page.title.trim() || !page.purpose.trim())
    ) {
      setError('请填写文档主题和每页的主题、内容目标。');
      return;
    }
    setSaving(true);
    setError('');
    const fields = ['title', 'purpose', 'layout', 'templateSlideId', 'templateSheetId'] as const;
    const changes = pages.flatMap((page) => {
      if (page.originalIndex === undefined) return [];
      const before = initial.pages[page.originalIndex];
      const changed = Object.fromEntries(
        fields
          .filter((key) => page[key] !== before[key])
          .map((key) => [
            key,
            key === 'layout' || key === 'templateSheetId' ? (page[key] ?? '') : page[key]
          ])
      );
      return Object.keys(changed).length ? [{ pageIndex: page.originalIndex + 1, ...changed }] : [];
    });
    const outline = {
      ...(title !== initial.title ? { title } : {}),
      pages: changes,
      appendPages: pages
        .filter((page) => page.originalIndex === undefined)
        .map((page) => ({
          title: page.title,
          purpose: page.purpose,
          layout: page.layout,
          templateSlideId: page.templateSlideId,
          templateSheetId: page.templateSheetId
        })),
      removePages: initial.pages.flatMap((_, index) =>
        pages.some((page) => page.originalIndex === index) ? [] : [index + 1]
      )
    };
    if (
      title === initial.title &&
      !changes.length &&
      !outline.appendPages.length &&
      !outline.removePages.length
    ) {
      onClose();
      return;
    }
    const saved = await session.run('updateoutline', { outline });
    setSaving(false);
    if (saved) onClose();
    else setError('大纲暂未保存，填写的内容已保留，请重试。');
  };
  const move = (index: number, offset: number) => {
    setPages((items) => {
      const next = [...items];
      const other = index + offset;
      // Keep original page addresses while swapping only pending instructions.
      next[index] = { ...items[other], originalIndex: items[index].originalIndex };
      next[other] = { ...items[index], originalIndex: items[other].originalIndex };
      return next;
    });
  };
  return (
    <Modal
      open
      title="模板与生成大纲"
      width={760}
      style={{ top: 24 }}
      styles={{
        body: { maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto', paddingInlineEnd: 16 }
      }}
      onCancel={onClose}
      onOk={() => void save()}
      okText="保存大纲"
      cancelText="取消"
      confirmLoading={saving}
      cancelButtonProps={{ disabled: saving }}
      closable={!saving}
      keyboard={!saving}
      mask={{ closable: !saving }}
    >
      <p>大纲决定每页的内容，模板与版式决定呈现方式。调整用于后续生成和单页重做。</p>
      {generation.templateName ? <p>当前模板：{generation.templateName}</p> : null}
      <label>
        文档主题
        <Input
          aria-label="大纲文档主题"
          value={title}
          maxLength={1024}
          disabled={saving}
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      <ol className="office-outline-editor">
        {pages.map((page, index) => {
          const completed =
            page.originalIndex !== undefined && page.originalIndex < initial.completedPages;
          const templateExists = slides.some((slide) => slide.slideId === page.templateSlideId);
          return (
            <li key={page.originalIndex ?? `new-${index}`}>
              <header>
                <strong>
                  {index + 1}. {generation.format === 'xlsx' ? '工作表' : '内容页'}
                </strong>
                <span>{completed ? '已生成' : '待生成'}</span>
                {!completed ? (
                  <>
                    <Button
                      type="text"
                      aria-label={`上移大纲第 ${index + 1} 页`}
                      disabled={saving || index <= initial.completedPages}
                      icon={<ArrowUp size={14} />}
                      onClick={() => move(index, -1)}
                    />
                    <Button
                      type="text"
                      aria-label={`下移大纲第 ${index + 1} 页`}
                      disabled={saving || index === pages.length - 1}
                      icon={<ArrowDown size={14} />}
                      onClick={() => move(index, 1)}
                    />
                    <Button
                      type="text"
                      aria-label={`移除大纲第 ${index + 1} 页`}
                      disabled={saving || pages.length === 1}
                      icon={<Trash2 size={14} />}
                      onClick={() =>
                        setPages((items) => items.filter((_, position) => position !== index))
                      }
                    />
                  </>
                ) : null}
              </header>
              <label>
                内容主题
                <Input
                  aria-label={`大纲第 ${index + 1} 页主题`}
                  value={page.title}
                  maxLength={generation.format === 'pptx' ? 64 : 1024}
                  disabled={saving}
                  onChange={(event) => update(index, { title: event.target.value })}
                />
              </label>
              <label>
                内容目标
                <Input.TextArea
                  aria-label={`大纲第 ${index + 1} 页目标`}
                  value={page.purpose}
                  maxLength={2000}
                  autoSize={{ minRows: 2, maxRows: 5 }}
                  disabled={saving}
                  onChange={(event) => update(index, { purpose: event.target.value })}
                />
              </label>
              {generation.format === 'xlsx' ? (
                <label>
                  工作表格式模板
                  <Select
                    aria-label={`大纲第 ${index + 1} 页工作表模板`}
                    value={page.templateSheetId ?? ''}
                    disabled={saving}
                    options={[
                      { value: '', label: '常规表格' },
                      ...(!sheets.some((sheet) => sheet.sheetId === page.templateSheetId) &&
                      page.templateSheetId
                        ? [
                            {
                              value: page.templateSheetId,
                              label:
                                initial.pages[page.originalIndex ?? -1]?.templateSheetName ||
                                '已选工作表格式'
                            }
                          ]
                        : []),
                      ...sheets.map((sheet) => ({ value: sheet.sheetId, label: sheet.name }))
                    ]}
                    onChange={(templateSheetId: string) => update(index, { templateSheetId })}
                  />
                  <small>
                    沿用表头、首个数据行格式、行高和列宽；本页主题、数据与公式按大纲生成。
                  </small>
                </label>
              ) : null}
              {generation.format === 'docx' ? (
                <p className="office-outline-template-note">
                  沿用当前文档的纸张、页边距和标题/正文样式。正文结构与内容由本页目标决定。
                </p>
              ) : null}
              {generation.designMode === 'newTheme' && layouts.length ? (
                <label>
                  版式
                  <Select
                    aria-label={`大纲第 ${index + 1} 页版式`}
                    value={page.layout}
                    placeholder="沿用生成方案"
                    disabled={saving}
                    options={layouts.map((value) => ({
                      value,
                      label: officeSlideLayoutLabels[value] ?? value
                    }))}
                    onChange={(layout: string) => update(index, { layout })}
                  />
                </label>
              ) : null}
              {generation.designMode === 'preserveTemplate' ? (
                <label>
                  模板页
                  <Select
                    aria-label={`大纲第 ${index + 1} 页模板`}
                    value={page.templateSlideId}
                    disabled={saving}
                    options={[
                      ...(!templateExists && page.templateSlideId
                        ? [
                            {
                              value: page.templateSlideId,
                              label: completed ? '沿用本页模板' : '原模板页'
                            }
                          ]
                        : []),
                      ...slides.map((slide, order) => ({
                        value: slide.slideId,
                        label: `第 ${order + 1} 页 · ${slide.elements.find((element) => element.text)?.text || '模板页'}`
                      }))
                    ]}
                    onChange={(templateSlideId: string) => update(index, { templateSlideId })}
                  />
                  {templateExists && page.templateSlideId ? (
                    <OfficeTemplatePreview
                      slideId={page.templateSlideId}
                      renderSlide={renderSlide}
                    />
                  ) : null}
                </label>
              ) : null}
            </li>
          );
        })}
      </ol>
      <Button
        disabled={saving || pages.length >= 30}
        icon={<Plus size={14} />}
        onClick={() =>
          setPages((items) =>
            items.length >= 30
              ? items
              : [
                  ...items,
                  {
                    title: '',
                    purpose: '',
                    ...(generation.designMode === 'preserveTemplate'
                      ? { templateSlideId: slides[0]?.slideId }
                      : {})
                  }
                ]
          )
        }
      >
        增加{generation.format === 'xlsx' ? '工作表' : '内容页'}
      </Button>
      {error ? <p role="alert">{error}</p> : null}
    </Modal>
  );
}
