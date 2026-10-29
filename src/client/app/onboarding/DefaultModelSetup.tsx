import { ModelLabel } from '@keeco/components/basic/ModelLabel';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Modal, Select } from '@keeco/components/basic';
import { SaveButton } from '@keeco/components/basic/Controls';
import { useAuth } from '@keeco/shared/auth';
import { useSelfExecutionModels } from '@keeco/shared/hooks';
import { useUserDefaultModel } from '../../shared/hooks/useUserDefaultModel';
import { ModelSetupWizard } from './ModelConnectionForm';
import { checkModelReadiness } from './modelReadiness';

/** The same recovery path is used by settings and every shared session composer. */
export function DefaultModelSetup({
  onClose,
  onReady,
  initialModelId
}: {
  onClose(): void;
  onReady?: () => void;
  initialModelId?: string;
}) {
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
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState('');
  const [selectedModel, setSelectedModel] = useState<string | undefined>(initialModelId);
  const candidate =
    selectedModel ?? (defaults.data?.available ? defaults.data.effectiveModelId : undefined);
  const verifyAndSave = async (id: string) => {
    if (checking || busy) return;
    setChecking(true);
    setCheckError('');
    try {
      const result = await checkModelReadiness(id);
      if (result.status !== 'available') throw new Error('model_unavailable');
      await defaults.save.mutateAsync(id);
      onReady?.();
    } catch {
      setCheckError('模型验证或保存未完成，请检查连接与授权后重试。');
    } finally {
      setChecking(false);
    }
  };
  const refresh = () => {
    void models.refetch();
    models.reloadProviders();
    models.providers.forEach((provider) => models.loadProviderModels(provider.id));
    void defaults.refetch();
  };
  const hasModels = Boolean(models.data?.length);
  const content = (
    <div className="default-model-picker">
      {hasModels && (
        <>
          <Select
            aria-label={interfaceCopy('会话默认模型')}
            placeholder={interfaceCopy('选择可用模型')}
            value={candidate}
            loading={models.isFetching || defaults.save.isPending || checking}
            disabled={defaults.save.isPending || checking || busy}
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
            onChange={setSelectedModel}
          />
          <p>{interfaceCopy('验证会产生少量模型用量。')}</p>
          <SaveButton
            loading={checking}
            disabled={busy || !candidate}
            onClick={() => {
              if (candidate) void verifyAndSave(candidate);
            }}
          >
            {interfaceCopy('验证并设为默认')}
          </SaveButton>
        </>
      )}
      {checkError && <p role="alert">{interfaceCopy(checkError)}</p>}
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
      {defaults.data?.defaultModelId && defaults.errorMessage && (
        <p role="alert">{defaults.errorMessage}</p>
      )}
      {models.isSuccess && !models.data?.length && (
        <p role="status">{interfaceCopy('暂无可用模型')}</p>
      )}
      {defaults.save.isError && <p role="alert">{interfaceCopy('默认模型保存失败，请重试。')}</p>}
      <Button type="text" disabled={checking || busy} onClick={refresh}>
        {interfaceCopy('刷新模型')}
      </Button>
      <Button type="text" disabled={checking || busy} onClick={() => setAdding(true)}>
        {interfaceCopy('连接模型服务')}
      </Button>
      {!onReady && (
        <>
          <Link to="/profile/model-access" onClick={onClose}>
            {interfaceCopy('管理模型服务')}
          </Link>
          {' · '}
          <Link to="/profile" onClick={onClose}>
            {interfaceCopy('查看企业资源')}
          </Link>
        </>
      )}
    </div>
  );
  const connection = (
    <div className="default-model-picker">
      <Button type="text" disabled={busy} onClick={() => setAdding(false)}>
        {interfaceCopy('返回选择模型')}
      </Button>
      <ModelSetupWizard
        embedded
        storageKey={`model-recovery:${user?.accountId}`}
        onClose={() => setAdding(false)}
        onConnected={() => {
          refresh();
          onReady?.();
        }}
        onBusyChange={setBusy}
      />
    </div>
  );
  return (
    <Modal
      open
      title={interfaceCopy(adding ? '连接模型服务' : '选择会话模型')}
      overlaySize="wide"
      footer={null}
      onCancel={() => {
        if (!busy && !checking) onClose();
      }}
      closable={!busy && !checking}
      keyboard={!busy && !checking}
      mask={{ closable: !busy && !checking }}
    >
      {adding ? connection : content}
    </Modal>
  );
}
