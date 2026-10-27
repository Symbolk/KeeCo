import { ModelLabel } from '@keeco/components/basic/ModelLabel';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Modal, Select } from '@keeco/components/basic';
import { useAuth } from '@keeco/shared/auth';
import { useSelfExecutionModels } from '@keeco/shared/hooks';
import { useUserDefaultModel } from '../../shared/hooks/useUserDefaultModel';
import { ModelSetupWizard } from './ModelConnectionForm';

/** The same recovery path is used by settings and every shared session composer. */
export function DefaultModelSetup({ onClose }: { onClose(): void }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { user } = useAuth();
  const defaults = useUserDefaultModel();
  const models = useSelfExecutionModels({
    enabled: true,
    includePersonalProviders: true,
    scopeKey: user?.accountId,
    selectedModelId: defaults.data?.effectiveModelId ?? undefined
  });
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const refresh = () => {
    void models.refetch();
    models.reloadProviders();
    models.providers.forEach((provider) => models.loadProviderModels(provider.id));
    void defaults.refetch();
  };
  return (
    <Modal
      open
      title={interfaceCopy('配置会话模型')}
      overlaySize="wide"
      footer={null}
      onCancel={() => {
        if (!busy) onClose();
      }}
      closable={!busy}
      mask={{ closable: !busy }}
    >
      <Select
        aria-label={interfaceCopy('会话默认模型')}
        placeholder={interfaceCopy('选择可用模型')}
        value={defaults.data?.available ? defaults.data.effectiveModelId : undefined}
        loading={models.isFetching || defaults.save.isPending}
        disabled={defaults.save.isPending}
        options={(models.data ?? []).map((model) => ({
          value: model.modelCatalogId || model.modelId,
          label: (
            <ModelLabel
              model={model}
            >{`${model.displayName || model.modelId} · ${model.providerName || '模型服务'}${model.personalDirect ? '（请先在模型服务中添加）' : ''}`}</ModelLabel>
          ),
          searchLabel: model.displayName || model.modelId,
          disabled: Boolean(model.unavailableReason) || model.personalDirect === true
        }))}
        onOpenChange={(open) => {
          if (open) models.providers.forEach((p) => models.loadProviderModels(p.id));
        }}
        onChange={(id) => defaults.save.mutate(id)}
      />
      {models.isError && <p role="alert">{interfaceCopy('模型目录读取失败，请刷新后重试。')}</p>}
      {models.providersError && (
        <p role="alert">
          {models.providersError}
          {interfaceCopy('，请刷新后重试。')}
        </p>
      )}
      {models.providers
        .filter((provider) => provider.error || provider.warning)
        .map((provider) => (
          <p key={provider.id} role="alert">
            {provider.name}：{provider.error || provider.warning}
          </p>
        ))}
      {defaults.errorMessage && <p role="alert">{defaults.errorMessage}</p>}
      {models.isSuccess && !models.data?.length && (
        <p role="status">
          {interfaceCopy(
            '当前没有可选择的模型。可连接自己的模型服务；企业提供的模型请在企业资源中核对授权。'
          )}
        </p>
      )}
      {defaults.save.isError && <p role="alert">{interfaceCopy('默认模型保存失败，请重试。')}</p>}
      {defaults.data?.available && (
        <p role="status">
          {interfaceCopy('默认模型：')}
          {defaults.label}
        </p>
      )}
      <Button type="text" onClick={refresh}>
        {interfaceCopy('刷新模型')}
      </Button>
      <Button type="text" onClick={() => setAdding(true)}>
        {interfaceCopy('连接模型服务')}
      </Button>
      <Link to="/profile/model-access" onClick={onClose}>
        {interfaceCopy('管理模型服务')}
      </Link>
      {' · '}
      <Link to="/profile" onClick={onClose}>
        {interfaceCopy('查看企业资源')}
      </Link>
      {adding && (
        <ModelSetupWizard
          embedded
          storageKey={`model-recovery:${user?.accountId}`}
          onClose={() => setAdding(false)}
          onConnected={refresh}
          onBusyChange={setBusy}
        />
      )}
      <Button type="text" disabled={busy} onClick={onClose}>
        {interfaceCopy('返回会话')}
      </Button>
    </Modal>
  );
}
