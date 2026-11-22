import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useRef, useState } from 'react';
import { Button as TextButton, FilePicker } from '@keeco/components/basic';
import { TextInput } from '@keeco/components/basic/TextFields';
import { ImagePlus, Link2, Trash2, X } from 'lucide-react';
import type { DocxBlock, OfficeCommand } from '@keeco/shared/api/types/office';
import { uploadAgentAttachment } from '@keeco/shared/api/agentAttachments';
import { createClientCorrelationToken } from '@keeco/shared/api/idempotency';
import type { OfficeSession } from './useOfficeSession';

type Props = {
  session: OfficeSession;
  block: DocxBlock;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
};
type Picture = NonNullable<DocxBlock['images']>[number];

async function upload(file: File) {
  if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 8 * 1024 * 1024)
    throw new Error(interfaceCopy('请选择不超过 8 MB 的 PNG 或 JPEG 图片。'));
  return uploadAgentAttachment(file);
}

export function OfficeWordInsertPicture({
  session,
  block,
  text,
  start,
  disabled,
  onBusy
}: Props & { text: string; start: number }) {
  useInterfaceLanguage();
  const input = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState('');
  const insert = async (file?: File) => {
    if (!file || disabled) return;
    onBusy(true);
    setNotice('');
    try {
      const saved = await session.prepareAgentReference();
      if (!saved) throw new Error(interfaceCopy('请先完成当前文档的保存。'));
      const current = saved.result?.inspect?.blocks?.find((item) => item.blockId === block.blockId);
      if (!current || current.text !== text || current.editable === false)
        throw new Error(interfaceCopy('插入位置已变化，请重新选择文字位置。'));
      const segments = current.textSegments ?? [current.text ?? ''];
      let index = 0,
        offset = Math.min(start, [...(current.text ?? '')].length);
      while (index < segments.length - 1 && offset >= [...segments[index]!].length)
        offset -= [...segments[index++]!].length;
      const attachment = await upload(file);
      const savedImage = await session.apply(
        `word-image:${createClientCorrelationToken()}`,
        [
          {
            type: 'insertImage',
            blockId: block.blockId,
            segmentIndex: index,
            start: offset,
            assetId: attachment.id,
            alt: file.name.replace(/\.[^.]+$/, '')
          }
        ],
        undefined,
        saved
      );
      if (!savedImage) throw new Error(interfaceCopy('文档已变化，图片未插入；请重新选择位置。'));
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : interfaceCopy('图片插入失败，请重试。'));
    } finally {
      onBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <span className="office-word-picture-insert">
      <TextButton
        type="text"
        aria-label={interfaceCopy('插入图片')}
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        <ImagePlus size={14} aria-hidden />
        {interfaceCopy('图片')}
      </TextButton>
      <FilePicker
        ref={input}

        accept="image/png,image/jpeg"
        aria-label={interfaceCopy('选择要插入的图片')}
        hidden
        onChange={(event) => void insert(event.target.files?.[0])}
      />
      {notice ? (
        <StatusNotice as="small" tone="info" role="status">
          {notice}
        </StatusNotice>
      ) : null}
    </span>
  );
}

export function OfficeWordPictureTools({
  session,
  block,
  image,
  disabled,
  onBusy,
  onClose
}: Props & { image: Picture; onClose: () => void }) {
  useInterfaceLanguage();
  const input = useRef<HTMLInputElement>(null);
  const [width, setWidth] = useState(String(image.widthPt ?? 144));
  const [height, setHeight] = useState(String(image.heightPt ?? 96));
  const [alt, setAlt] = useState(image.alt);
  const [ratio, setRatio] = useState(true);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    setWidth(String(image.widthPt ?? 144));
    setHeight(String(image.heightPt ?? 96));
    setAlt(image.alt);
  }, [image.imageId, image.widthPt, image.heightPt, image.alt]);
  const target = { blockId: block.blockId, imageId: image.imageId, imageIndex: image.imageIndex };
  const change = async (properties: Record<string, unknown>) => {
    if (disabled) return;
    const saved = await session.prepareAgentReference();
    if (!saved) return;
    await session.apply(
      `word-image:${createClientCorrelationToken()}`,
      [{ type: 'setImageProperties', ...target, ...properties } as OfficeCommand],
      undefined,
      saved
    );
  };
  const size = (axis: 'widthPt' | 'heightPt', value: string) => {
    const number = Number(value);
    if (!Number.isFinite(number) || number < 1 || number > 1440) {
      setNotice(interfaceCopy('图片尺寸应在 1–1440 磅之间。'));
      return;
    }
    setNotice('');
    void change(
      ratio
        ? { [axis]: number }
        : { widthPt: Number(width), heightPt: Number(height), [axis]: number }
    );
  };
  const replace = async (file?: File) => {
    if (!file || disabled) return;
    onBusy(true);
    setNotice('');
    try {
      const saved = await session.prepareAgentReference();
      if (!saved) throw new Error(interfaceCopy('请先完成当前文档的保存。'));
      const attachment = await upload(file);
      const changed = await session.apply(
        `word-image:${createClientCorrelationToken()}`,
        [{ type: 'replaceImage', ...target, assetId: attachment.id }],
        undefined,
        saved
      );
      if (!changed) throw new Error(interfaceCopy('文档已变化，图片未替换；请重新选择图片。'));
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : interfaceCopy('图片替换失败，请重试。'));
    } finally {
      onBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <div
      className="office-edit-toolbar office-context-actions office-word-format-actions office-word-picture-tools"
      role="toolbar"
      aria-label={interfaceCopy('图片编辑工具')}
    >
      <strong>{interfaceCopy('图片')}</strong>
      <label>
        {interfaceCopy('宽')}
        <TextInput
          type="number"
          aria-label={interfaceCopy('图片宽度（磅）')}
          value={width}
          min={1}
          max={1440}
          step={1}
          disabled={disabled}
          onChange={(event) => setWidth(event.target.value)}
          onBlur={() => {
            if (Number(width) !== image.widthPt) size('widthPt', width);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      </label>
      <label>
        {interfaceCopy('高')}
        <TextInput
          type="number"
          aria-label={interfaceCopy('图片高度（磅）')}
          value={height}
          min={1}
          max={1440}
          step={1}
          disabled={disabled}
          onChange={(event) => setHeight(event.target.value)}
          onBlur={() => {
            if (Number(height) !== image.heightPt) size('heightPt', height);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      </label>
      <TextButton
        type="text"
        aria-label={interfaceCopy('锁定图片比例')}
        aria-pressed={ratio}
        disabled={disabled}
        onClick={() => setRatio((value) => !value)}
      >
        <Link2 size={14} aria-hidden />
      </TextButton>
      <TextInput
        data-control="image-alt"
        aria-label={interfaceCopy('图片替代文字')}
        value={alt}
        maxLength={1000}
        disabled={disabled}
        placeholder={interfaceCopy('图片说明')}
        onChange={(event) => setAlt(event.target.value)}
        onBlur={() => {
          if (alt !== image.alt) void change({ alt });
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
      <TextButton type="text" disabled={disabled} onClick={() => input.current?.click()}>
        {interfaceCopy('替换图片')}
      </TextButton>
      <FilePicker
        ref={input}

        accept="image/png,image/jpeg"
        hidden
        aria-label={interfaceCopy('选择替换图片')}
        onChange={(event) => void replace(event.target.files?.[0])}
      />
      <TextButton
        type="text"
        aria-label={interfaceCopy('删除图片')}
        disabled={disabled}
        onClick={async () => {
          const saved = await session.prepareAgentReference();
          if (
            saved &&
            (await session.apply(
              `word-image:${createClientCorrelationToken()}`,
              [{ type: 'deleteImage', ...target }],
              undefined,
              saved
            ))
          )
            onClose();
        }}
      >
        <Trash2 size={14} aria-hidden />
      </TextButton>
      <TextButton type="text" aria-label={interfaceCopy('结束图片编辑')} onClick={onClose}>
        <X size={14} aria-hidden />
      </TextButton>
      {notice ? (
        <StatusNotice as="small" tone="info" role="status">
          {notice}
        </StatusNotice>
      ) : null}
    </div>
  );
}
