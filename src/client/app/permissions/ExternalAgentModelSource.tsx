import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useState } from 'react';
import { Button, Select } from '@keeco/components/basic';
import type { ExternalAgentSetup } from '@keeco/contracts';
import type { AuthorizedModel } from '../../shared/api/types';
import { apiGet } from '../../shared/api';
import { apiCommand } from '../../shared/api/client';
import './ExternalAgentModelSource.css';

/** Optional connection settings, kept out of the conversation composer. */
export function ExternalAgentModelSource({
  provider,
  models,
  disabled
}: {
  provider: 'deepseek-harness' | 'openclaw' | 'hermes-agent';
  models: AuthorizedModel[];
  disabled?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [mode, setMode] = useState<'local' | 'keeco'>('local');
  const [model, setModel] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void apiGet<ExternalAgentSetup>(`/api/v1/external-agents/${provider}/setup`)
      .then((value) => {
        if (!active) return;
        const source = value.authMode === 'keeco' ? 'keeco' : 'local';
        setMode(source);
        setModel(value.model);
        setSaved(`${source}:${value.model}`);
      })
      .catch(() => {
        if (active) setError('模型来源读取失败，请稍后重试。');
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [provider]);
  const options = models.filter(
    (item) =>
      !item.modelId.startsWith('connected/') &&
      item.nativeProtocols?.some((p) => p === 'anthropic.messages' || p === 'openai.chat')
  );
  async function save() {
    setBusy(true);
    setError('');
    try {
      const selected = mode === 'local' ? '' : model;
      await apiCommand(`/api/v1/external-agents/${provider}/setup/connection`, {
        authMode: mode,
        model: selected
      });
      setModel(selected);
      setSaved(`${mode}:${selected}`);
      window.dispatchEvent(new Event('keeco:external-agents-changed'));
    } catch {
      setError('模型来源保存失败，请重新选择可用模型。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="external-model-source" aria-label={interfaceCopy('智能体模型来源')}>
      <div className="external-model-source-controls">
        <span className="external-model-source-label">{interfaceCopy('模型来源')}</span>
        <Select
          aria-label={interfaceCopy('模型来源')}
          value={mode}
          disabled={disabled || busy}
          onChange={setMode}
          options={[
            { value: 'local', label: interfaceCopy('沿用本机配置') },
            { value: 'keeco', label: interfaceCopy('使用 KeeCo 模型') }
          ]}
        />
        {mode === 'keeco' && (
          <Select
            aria-label={interfaceCopy('智能体使用的 KeeCo 模型')}
            placeholder={interfaceCopy('选择已授权模型')}
            value={model || undefined}
            disabled={disabled || busy}
            onChange={setModel}
            options={[
              ...(model &&
              !options.some(
                (item) => item.modelId === model || (item.modelCatalogId ?? item.id) === model
              )
                ? [{ value: model, label: interfaceCopy('当前模型暂不可用'), disabled: true }]
                : []),
              ...options.map((item) => ({
                value:
                  model === item.modelId
                    ? item.modelId
                    : (item.modelCatalogId ?? item.id ?? item.modelId),
                label: item.displayName
              }))
            ]}
          />
        )}
        {saved !== `${mode}:${model}` && (
          <Button
            type="text"
            loading={busy}
            disabled={disabled || busy || (mode === 'keeco' && !model)}
            onClick={() => void save()}
          >
            {interfaceCopy('应用')}
          </Button>
        )}
      </div>
      {mode === 'keeco' && !options.length && (
        <StatusNotice as="p" tone="neutral">
          {interfaceCopy('暂无兼容模型，请先在 KeeCo 模型设置中添加可用连接。')}
        </StatusNotice>
      )}
      {error && (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
        </StatusNotice>
      )}
    </section>
  );
}
