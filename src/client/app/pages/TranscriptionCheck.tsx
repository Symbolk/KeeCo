import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useRef, useState } from 'react';
import { Button, Input, Modal } from '@keeco/components/basic';
import { apiRequest } from '@keeco/shared/api/client';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

export function TranscriptionCheck({
  id,
  name,
  close
}: {
  id: string;
  name: string;
  close(): void;
}) {
  const [file, setFile] = useState<File>();
  const [result, setResult] = useState('');
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  async function transcribe() {
    if (!file || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(false);
    setResult('');
    const form = new FormData();
    form.set('model', id);
    form.set('file', file);
    try {
      const response = await apiRequest<{ text: string }>(
        '/api/self/v1/gateway/audio/transcriptions',
        { rawBody: form }
      );
      if (typeof response.text !== 'string' || !response.text.trim())
        throw new Error('empty_transcription');
      setResult(response.text);
    } catch {
      setError(true);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      title={interfaceCopy('语音转写')}
      footer={null}
      onCancel={busy ? undefined : close}
      closable={!busy}
      keyboard={!busy}
      mask={{ closable: !busy }}
    >
      <p>{name}</p>
      <Input
        type="file"
        accept="audio/*"
        aria-label={interfaceCopy('音频文件')}
        disabled={busy}
        onChange={(e) => {
          setFile(e.target.files?.[0]);
          setResult('');
          setError(false);
        }}
      />
      <p>{interfaceCopy('所选音频将发送至此供应商，按服务计费。')}</p>
      <Button
        type="primary"
        disabled={!file || busy}
        loading={busy}
        onClick={() => void transcribe()}
      >
        {interfaceCopy('开始转写')}
      </Button>
      {error && (
        <StatusNotice as="p" tone="error" role="alert">
          {interfaceCopy('转写失败，请检查模型、音频格式和服务额度后重试。')}
        </StatusNotice>
      )}
      {result && (
        <StatusNotice as="p" tone="info" role="status" className="personal-model-transcript">
          {result}
        </StatusNotice>
      )}
    </Modal>
  );
}
