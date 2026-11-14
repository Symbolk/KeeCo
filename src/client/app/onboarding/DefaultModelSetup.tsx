import { useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, ChevronRight, Plus } from 'lucide-react';
import { Button, Modal, ContentState, UnifiedSearchInput } from '@keeco/components/basic';
import { ModelOriginMark } from '@keeco/components/basic/ModelOriginMark';
import { BrandLogoAvatar } from '@keeco/components/basic/BrandLogoAvatar';
import { resolveModelProviderLogo } from '@keeco/shared/brandLogos';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { composerModelCapabilities } from '@keeco/shared/composerModelCapabilities';
import { useSelfExecutionModels } from '@keeco/shared/hooks';
import { useUserDefaultModel } from '@keeco/shared/hooks/useUserDefaultModel';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ModelSetupHeading } from '@keeco/components/advanced/ProviderConnectionFields';
import { ModelSetupWizard } from './ModelConnectionForm';
import { checkModelReadiness } from './modelReadiness';
import { PersonalWelcomeFlow } from './PersonalWelcomeFlow';

/** The same recovery path is used by settings and every shared session composer. */
export function DefaultModelSetup({
  onClose,
  onReady,
  initialModelId,
  firstUse = false
}: {
  onClose(): void;
  onReady?: () => void;
  initialModelId?: string;
  firstUse?: boolean;
}) {
  useInterfaceLanguage();
  const { user } = useAuth();
  const scopeKey = authSubjectId(user);
  const defaults = useUserDefaultModel({ refetchOnMount: false, retryOnMount: false });
  // Only registered, authorized chat models can be saved as a default.
  const models = useSelfExecutionModels({ scopeKey });
  const [step, setStep] = useState<'welcome' | 'connect' | 'choose'>();
  const [formBusy, setFormBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [checking, setChecking] = useState<string>();
  const [actionError, setActionError] = useState('');
  const pending = useRef(false);
  const usageNoteId = useId();
  const finish = onReady ?? onClose;
  const rows = (models.data ?? []).map((model) => ({
    id: model.modelCatalogId || model.modelId,
    name: model.displayName || model.modelId,
    capabilities: composerModelCapabilities(model),
    model
  }));
  const effective = defaults.data?.available ? defaults.data.effectiveModelId : undefined;
  const currentId = defaults.data?.defaultModelId === 'auto' ? undefined : effective;
  const preferred = initialModelId ?? effective;
  const query = search.trim().toLowerCase();
  const visible = rows
    .filter(({ name, model, capabilities }) =>
      [name, model.upstreamModelId, model.providerName, ...capabilities].some((value) =>
        value?.toLowerCase().includes(query)
      )
    )
    .sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred));
  const readError = defaults.isError || models.isError;
  const loading = !readError && (models.isPending || defaults.isPending);
  const empty = !readError && !loading && rows.length === 0;
  const prior = defaults.data?.defaultModelId;
  const brokenDefault = !defaults.data?.available && prior && prior !== 'auto';
  // Retain the active flow when verification or periodic refetches update the catalog.
  if (empty && (!step || step === 'choose'))
    setStep(!step && firstUse && !brokenDefault ? 'welcome' : 'connect');
  const connecting = step === 'connect';
  const refresh = () => {
    void models.refetch();
    void defaults.refetch();
  };
  const storageKey = `model-recovery:${scopeKey}`;
  if (step === 'welcome')
    return (
      <PersonalWelcomeFlow
        dialog
        signedIn
        storageKey={storageKey}
        modelState="empty"
        onDismiss={onClose}
        onStart={() => {
          refresh();
          finish();
        }}
      />
    );

  async function verifyAndSave(id: string) {
    if (pending.current) return;
    pending.current = true;
    setChecking(id);
    setActionError('');
    let verified = false;
    try {
      const result = await checkModelReadiness(id);
      if (result.status !== 'available') throw new Error('model_unavailable');
      verified = true;
      await defaults.save.mutateAsync(id);
      finish();
    } catch {
      setActionError(
        verified ? '默认模型保存失败，请重试。' : '模型验证失败，请检查连接或选择其他模型。'
      );
    } finally {
      pending.current = false;
      setChecking(undefined);
    }
  }
  const blocked = Boolean(checking) || formBusy;
  return (
    <Modal
      open
      className="model-setup-modal"
      title={
        <ModelSetupHeading label={interfaceCopy(connecting ? '连接模型服务' : '选择默认模型')} />
      }
      overlaySize="standard"
      footer={null}
      onCancel={blocked ? undefined : onClose}
      closable={!blocked}
      keyboard={!blocked}
      mask={{ closable: !blocked }}
    >
      <div className="default-model-picker">
        {readError && (
          <div className="default-model-read-error" role="alert">
            <span>
              {models.isError
                ? interfaceCopy('模型目录读取失败，请刷新后重试。')
                : defaults.errorMessage}
            </span>
            <Button
              type="text"
              loading={models.isFetching || defaults.isFetching}
              disabled={blocked}
              onClick={refresh}
            >
              {interfaceCopy('重试')}
            </Button>
          </div>
        )}
        {brokenDefault && !defaults.isError && (
          <p role="status">
            {interfaceCopy('默认模型暂不可用')}
            {' · '}
            {prior.startsWith('connected/') ? (
              <Link to="/profile" onClick={onClose}>
                {interfaceCopy('查看企业资源')}
              </Link>
            ) : (
              <Link to="/settings/models?tab=services" onClick={onClose}>
                {interfaceCopy('管理模型服务')}
              </Link>
            )}
          </p>
        )}
        {(connecting || step === 'choose') && (
          <div className="default-model-connection" hidden={!connecting}>
            {rows.length > 0 && (
              <Button
                type="text"
                className="default-model-back"
                icon={<ArrowLeft size={16} />}
                disabled={formBusy}
                onClick={() => setStep('choose')}
              >
                {interfaceCopy('返回选择模型')}
              </Button>
            )}
            <ModelSetupWizard
              embedded
              canConfigure={connecting}
              storageKey={storageKey}
              onBusyChange={setFormBusy}
              onClose={onClose}
              onConnected={() => {
                refresh();
                finish();
              }}
            />
            {empty && !brokenDefault && !onReady && !formBusy && (
              <Link
                className="default-model-alternative"
                to="/profile/connections"
                onClick={onClose}
              >
                {interfaceCopy('连接企业资源')}
              </Link>
            )}
          </div>
        )}
        {!connecting &&
          (loading ? (
            <div role="status">
              <ContentState busy title={interfaceCopy('正在加载模型…')} />
            </div>
          ) : (
            <>
              {initialModelId &&
                models.isSuccess &&
                !rows.some((row) => row.id === initialModelId) && (
                  <p role="status">{interfaceCopy('所选模型当前不可用，请重新选择。')}</p>
                )}
              {rows.length > 0 && (
                <>
                  {(rows.length > 6 || search) && (
                    <UnifiedSearchInput
                      value={search}
                      onChange={setSearch}
                      placeholder={interfaceCopy('搜索模型或供应商')}
                    />
                  )}
                  <p className="default-model-note" id={usageNoteId}>
                    {interfaceCopy('设为默认前会验证模型，并产生少量用量。')}
                  </p>
                  <ul className="default-model-list">
                    {visible.map(({ id, name, model, capabilities }) => {
                      const current = id === currentId;
                      const action = current ? '重新验证' : '设为默认';
                      return (
                        <li
                          key={id}
                          className="default-model-row"
                          data-current={current || undefined}
                        >
                          <BrandLogoAvatar
                            label={name}
                            logo={resolveModelProviderLogo(
                              model.upstreamModelId,
                              name,
                              model.providerName
                            )}
                            className="default-model-logo"
                          />
                          <div className="default-model-row-copy">
                            <strong>{name}</strong>
                            <span className="default-model-source">
                              <ModelOriginMark
                                origin={model.modelOrigin}
                                enterpriseProvided={model.enterpriseProvided}
                              />
                              {model.providerName}
                            </span>
                            <div className="default-model-capabilities">
                              {capabilities.map((capability) => (
                                <small key={capability}>{capability}</small>
                              ))}
                            </div>
                          </div>
                          <div className="default-model-row-action">
                            {current && (
                              <span className="default-model-current">
                                <Check size={14} aria-hidden />
                                {interfaceCopy('当前默认')}
                              </span>
                            )}
                            {(!current || onReady) && (
                              <Button
                                variant={current ? 'text' : 'filled'}
                                color="purple"
                                aria-label={
                                  current
                                    ? interfaceCopy('重新验证')
                                    : interfaceCopy('将 {{name}} 设为默认', { name })
                                }
                                aria-describedby={usageNoteId}
                                loading={checking === id}
                                disabled={blocked}
                                onClick={() => void verifyAndSave(id)}
                              >
                                {interfaceCopy(action)}
                                <ChevronRight size={14} aria-hidden />
                              </Button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  {!visible.length && <p role="status">{interfaceCopy('没有匹配的模型')}</p>}
                </>
              )}
              {actionError && <p role="alert">{interfaceCopy(actionError)}</p>}
              <Button
                type="text"
                className="default-model-back"
                icon={<Plus size={16} />}
                disabled={blocked}
                onClick={() => {
                  setActionError('');
                  setStep('connect');
                }}
              >
                {interfaceCopy('连接模型服务')}
              </Button>
            </>
          ))}
      </div>
    </Modal>
  );
}
