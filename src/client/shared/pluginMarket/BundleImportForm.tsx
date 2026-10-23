import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { FilePicker, ChoiceInput } from '@keeco/components/basic/SpecialFields';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { pluginMarketApi } from '../api/pluginMarket';
import { createClientIdempotencyKey } from '../api/idempotency';

const maximumBundleBytes = 8 * 1024 * 1024 * 1024;

export function BundleImportForm({ onImported }: { onImported: () => void }) {
  useInterfaceLanguage();
  const [selection, setSelection] = useState<{ file: File; key: string } | null>(null);
  const [admit, setAdmit] = useState(true);
  const [validationError, setValidationError] = useState('');
  const uploadController = useRef<AbortController | null>(null);
  useEffect(() => () => uploadController.current?.abort(), []);
  const upload = useMutation({
    mutationFn: ({ file, key, approve }: { file: File; key: string; approve: boolean }) => {
      uploadController.current = new AbortController();
      return pluginMarketApi.importBundle(file, approve, key, uploadController.current.signal);
    },
    onSuccess: onImported
  });
  return (
    <section className="lk-community-search" aria-label={interfaceCopy('上传企业插件')}>
      <h2>{interfaceCopy('上传企业插件')}</h2>
      <p>
        {interfaceCopy(
          '选择开发者提供的完整签名发行包。上传后校验发布者和包内容，安装需要另行发起。'
        )}
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (selection && !validationError) upload.mutate({ ...selection, approve: admit });
        }}
      >
        <div>
          <FilePicker
            aria-label={interfaceCopy('插件发行包')}

            accept=".zip,application/zip,application/vnd.tlaic.plugin-bundle+zip"
            disabled={upload.isPending}
            onChange={(event) => {
              upload.reset();
              const file = event.target.files?.[0];
              const invalid = file && (file.size === 0 || file.size > maximumBundleBytes);
              setValidationError(
                invalid ? interfaceCopy('请选择非空且不超过 8 GiB 的发行包。') : ''
              );
              setSelection(
                file && !invalid ? { file, key: createClientIdempotencyKey('plugin-bundle') } : null
              );
            }}
          />
        </div>
        <ChoiceInput
          type="checkbox"
          checked={admit}
          disabled={upload.isPending}
          onChange={(event) => {
            setAdmit(event.target.checked);
            upload.reset();
            setSelection((current) =>
              current ? { ...current, key: createClientIdempotencyKey('plugin-bundle') } : null
            );
          }}
        >
          {' '}
          {interfaceCopy('同时批准并上架到企业目录')}
        </ChoiceInput>
        <ControlButton
          htmlType="submit"
          disabled={!selection || upload.isPending || upload.isSuccess}
        >
          {upload.isPending
            ? interfaceCopy('正在上传并校验…')
            : admit
              ? interfaceCopy('上传并上架')
              : interfaceCopy('上传待审核')}
        </ControlButton>
        {upload.isPending && (
          <ControlButton htmlType="button" onClick={() => uploadController.current?.abort()}>
            {interfaceCopy('取消上传')}
          </ControlButton>
        )}
      </form>
      {validationError && <p role="alert">{validationError}</p>}
      {upload.isError && (
        <p role="alert">
          {upload.error instanceof Error
            ? upload.error.message
            : interfaceCopy('上传失败，请重试。')}
        </p>
      )}
      {upload.isSuccess && (
        <p role="status">
          {upload.data.decision === 'approved'
            ? interfaceCopy('发行包已验证并加入企业目录，可以选择版本安装。')
            : interfaceCopy('发行包已验证，等待企业准入审核。')}
        </p>
      )}
    </section>
  );
}
