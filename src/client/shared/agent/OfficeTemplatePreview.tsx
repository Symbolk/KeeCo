import { useEffect, useState } from 'react';

/** Render the real source page; a color swatch is not a template preview. */
export function OfficeTemplatePreview({
  slideId,
  renderSlide
}: {
  slideId: string;
  renderSlide: (id: string) => Promise<string>;
}) {
  const [preview, setPreview] = useState<{ id: string; svg?: string; failed?: boolean }>();
  useEffect(() => {
    let active = true;
    void renderSlide(slideId)
      .then((svg) => {
        if (active) setPreview({ id: slideId, svg });
      })
      .catch(() => {
        if (active) setPreview({ id: slideId, failed: true });
      });
    return () => {
      active = false;
    };
  }, [slideId, renderSlide]);
  const current = preview?.id === slideId ? preview : undefined;
  return (
    <figure className="office-template-preview">
      {current?.svg ? (
        <img
          alt="所选模板页预览"
          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(current.svg)}`}
        />
      ) : (
        <span>{current?.failed ? '此模板页暂不可预览' : '正在读取模板页…'}</span>
      )}
      <figcaption>实际模板页 · 内容按本页主题与目标生成</figcaption>
    </figure>
  );
}
