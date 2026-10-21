import {
  App,
  Button,
  Form,
  Image,
  Modal,
  Popconfirm,
  Space,
  Tag,
  Typography
} from '@keeco/components/basic';
import {
  FooterToolbar,
  ProCard,
  ProForm,
  ProFormSelect,
  ProFormText
} from '@keeco/components/advanced/ProControls';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, RotateCcw, Save, Upload as UploadIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBlocker, useSearchParams } from 'react-router-dom';
import type { TFunction } from 'i18next';
import { ApiError } from '@keeco/shared/api';
import {
  brandingApi,
  profileToUpdateRequest,
  resolveBrandingAsset,
  useBranding,
  type BrandingAssetSlot,
  type BrandingProfile,
  type UpdateBrandingProfileRequest
} from '@keeco/shared/branding';
import { FormSection, QueryState } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import {
  BrandingAssetCropUpload,
  type BrandingAssetCropUploadProps,
  type BrandingCropLabels
} from '@keeco/components/advanced/BrandingAssetCropUpload';
import './BrandingPage.css';

const { Text } = Typography;

interface BrandingFormValues extends Omit<UpdateBrandingProfileRequest, 'loginStoryLines'> {
  loginStoryText: string;
}

interface AssetDefinition {
  slot: BrandingAssetSlot;
  title: string;
  accept: string;
  maxBytes: number;
  darkPreview?: boolean;
}

export default function BrandingPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [searchParams] = useSearchParams();
  const hostId = searchParams.get('hostId')?.trim() || undefined;
  const [form] = Form.useForm<BrandingFormValues>();
  const queryClient = useQueryClient();
  const { reload: reloadPublicBranding } = useBranding();
  const [busySlot, setBusySlot] = useState<BrandingAssetSlot | null>(null);
  const [dirty, setDirty] = useState(false);
  const themeColor = Form.useWatch('themeColor', form);
  const brandingQueryKey = ['branding', 'management', hostId ?? 'default'] as const;

  const assetDefinitions: AssetDefinition[] = useMemo(
    () => [
      {
        slot: 'logo',
        title: t('brandingPage.assetLogoTitle'),
        accept: 'image/png,image/jpeg,image/webp',
        maxBytes: 2 << 20
      },
      {
        slot: 'logo_dark',
        title: t('brandingPage.assetLogoDarkTitle'),
        accept: 'image/png,image/jpeg,image/webp',
        maxBytes: 2 << 20,
        darkPreview: true
      },
      {
        slot: 'logo_mark',
        title: t('brandingPage.assetMarkTitle'),
        accept: 'image/png,image/jpeg,image/webp',
        maxBytes: 2 << 20
      },
      {
        slot: 'favicon',
        title: t('brandingPage.assetFaviconTitle'),
        accept: 'image/png,image/x-icon,image/vnd.microsoft.icon',
        maxBytes: 512 << 10
      }
    ],
    [t]
  );

  const query = useQuery<BrandingProfile, ApiError>({
    queryKey: brandingQueryKey,
    queryFn: () => brandingApi.manageProfile(hostId)
  });
  const updateMutation = useMutation<BrandingProfile, ApiError, UpdateBrandingProfileRequest>({
    mutationFn: (body) => brandingApi.updateProfile(body, hostId)
  });

  useEffect(() => {
    if (!query.data || dirty) return;
    form.setFieldsValue(profileToForm(query.data));
    setDirty(false);
  }, [dirty, form, query.data]);

  useEffect(() => {
    if (!dirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [dirty]);

  const blocker = useBlocker(dirty);

  const saveProfile = async () => {
    try {
      const values = await form.validateFields();
      // loginStoryText has no bound field on this page anymore; keep the stored
      // value pass-through so existing story lines survive unrelated saves.
      const merged = { ...form.getFieldsValue(true), ...values };
      const profile = await updateMutation.mutateAsync(formToRequest(merged));
      queryClient.setQueryData(brandingQueryKey, profile);
      await reloadPublicBranding();
      form.setFieldsValue(profileToForm(profile));
      setDirty(false);
      message.success(t('brandingPage.saveSuccess'));
    } catch (reason) {
      if (isFormValidationError(reason)) return;
      message.error(brandingErrorMessage(reason, 'save', t));
    }
  };

  const restoreSaved = () => {
    if (!query.data) return;
    form.setFieldsValue(profileToForm(query.data));
    setDirty(false);
  };

  const uploadAsset = async (definition: AssetDefinition, file: File) => {
    if (file.size > definition.maxBytes) {
      message.error(t('brandingPage.uploadTooLarge'));
      return;
    }
    setBusySlot(definition.slot);
    try {
      const asset = await brandingApi.uploadAsset(definition.slot, file, hostId);
      queryClient.setQueryData<BrandingProfile>(brandingQueryKey, (current) =>
        current ? { ...current, assets: { ...current.assets, [definition.slot]: asset } } : current
      );
      await reloadPublicBranding();
      message.success(t('brandingPage.uploadSuccess'));
    } catch (reason) {
      message.error(brandingErrorMessage(reason, 'upload', t));
    } finally {
      setBusySlot(null);
    }
  };

  const resetAsset = async (slot: BrandingAssetSlot) => {
    setBusySlot(slot);
    try {
      await brandingApi.resetAsset(slot, hostId);
      queryClient.setQueryData<BrandingProfile>(brandingQueryKey, (current) => {
        if (!current) return current;
        const assets = { ...current.assets };
        delete assets[slot];
        return { ...current, assets };
      });
      await reloadPublicBranding();
      message.success(t('brandingPage.resetSuccess'));
    } catch (reason) {
      message.error(brandingErrorMessage(reason, 'reset', t));
      throw reason;
    } finally {
      setBusySlot(null);
    }
  };

  return (
    <ProPageContainer
      workspace={query.isLoading || Boolean(query.error)}
      surface="admin"
      className="branding-page"
    >
      <Modal
        open={blocker.state === 'blocked'}
        title={t('brandingPage.unsavedLeave')}
        okText="放弃修改并离开"
        cancelText="继续编辑"
        okButtonProps={{ danger: true }}
        onOk={() => {
          if (blocker.state === 'blocked') blocker.proceed();
        }}
        onCancel={() => {
          if (blocker.state === 'blocked') blocker.reset();
        }}
      />
      <QueryState
        layout="fill"
        isLoading={query.isLoading}
        error={query.error}
        data={query.data}
        isEmpty={() => false}
        onRetry={() => void query.refetch()}
        errorMessage={t('brandingPage.loadError')}
        errorDescription={t('brandingPage.loadErrorDescription')}
      >
        {(profile) => (
          <>
            <ProForm<BrandingFormValues>
              form={form}
              submitter={false}
              layout="vertical"
              requiredMark="optional"
              className="branding-form"
              onValuesChange={() => setDirty(true)}
            >
              <FormSection columns={3}>
                <ProFormText
                  name="companyName"
                  label={t('brandingPage.companyName')}
                  rules={[{ required: true, message: t('brandingPage.companyNameRequired') }]}
                  fieldProps={{ maxLength: 120 }}
                />
                <ProFormText
                  name="companyShortName"
                  label={t('brandingPage.companyShortName')}
                  rules={[{ required: true, message: t('brandingPage.companyShortNameRequired') }]}
                  fieldProps={{ maxLength: 120 }}
                />
                <ProFormText
                  name="productName"
                  label={t('brandingPage.productName')}
                  rules={[{ required: true, message: t('brandingPage.productNameRequired') }]}
                  fieldProps={{ maxLength: 120 }}
                />
                <ProFormText
                  name="productShortName"
                  label={t('brandingPage.productShortName')}
                  rules={[{ required: true, message: t('brandingPage.productShortNameRequired') }]}
                  fieldProps={{ maxLength: 120 }}
                />
                <ProFormSelect
                  name="defaultLocale"
                  label={t('brandingPage.defaultLocale')}
                  rules={[{ required: true }]}
                  options={LOCALE_OPTIONS}
                  fieldProps={{ allowClear: false }}
                />
                <ProFormText
                  name="themeColor"
                  label={t('brandingPage.themeColor')}
                  rules={[
                    { required: true },
                    {
                      pattern: /^#[0-9A-Fa-f]{6}$/,
                      message: t('brandingPage.themeColorInvalid')
                    }
                  ]}
                  fieldProps={{
                    placeholder: '#7C3AED',
                    prefix: (
                      <span
                        aria-hidden="true"
                        className="branding-color-dot"
                        style={
                          /^#[0-9A-Fa-f]{6}$/.test(themeColor ?? '')
                            ? { background: themeColor }
                            : undefined
                        }
                      />
                    )
                  }}
                />
              </FormSection>

              <FormSection columns={3}>
                <ProFormText
                  name="loginCardSubtitle"
                  label={t('brandingPage.loginSubtitle')}
                  rules={[{ required: true, message: t('brandingPage.loginSubtitleRequired') }]}
                  fieldProps={{ maxLength: 120 }}
                />
                <ProFormText
                  name="adminTitle"
                  label={t('brandingPage.adminTitle')}
                  rules={[{ required: true }]}
                  fieldProps={{ maxLength: 120 }}
                />
                <ProFormText
                  name="appTitle"
                  label={t('brandingPage.appTitle')}
                  rules={[{ required: true }]}
                  fieldProps={{ maxLength: 120 }}
                />
              </FormSection>

              <FormSection columns={3}>
                <ProFormText
                  name="copyrightText"
                  label={t('brandingPage.copyright')}
                  fieldProps={{ maxLength: 120 }}
                />
                <ProFormText
                  name="icpNumber"
                  label={t('brandingPage.icp')}
                  fieldProps={{ maxLength: 120 }}
                />
                <ProFormText
                  name="supportEmail"
                  label={t('brandingPage.supportEmail')}
                  rules={[{ type: 'email' }]}
                  fieldProps={{ maxLength: 120 }}
                />
                <ProFormText
                  name="supportUrl"
                  label={t('brandingPage.supportUrl')}
                  rules={urlRules(t)}
                  fieldProps={{ placeholder: 'https://', maxLength: 300 }}
                />
                <ProFormText
                  name="privacyUrl"
                  label={t('brandingPage.privacyUrl')}
                  rules={urlRules(t)}
                  fieldProps={{ placeholder: 'https://', maxLength: 300 }}
                />
                <ProFormText
                  name="termsUrl"
                  label={t('brandingPage.termsUrl')}
                  rules={urlRules(t)}
                  fieldProps={{ placeholder: 'https://', maxLength: 300 }}
                />
              </FormSection>

              <FormSection columns={1}>
                <div className="branding-assets-grid">
                  {assetDefinitions.map((definition) => {
                    const customAsset = profile.assets[definition.slot];
                    const previewURL = resolveBrandingAsset(profile, definition.slot);
                    return (
                      <ProCard
                        key={definition.slot}
                        className="branding-asset-card"
                        variant="outlined"
                        size="small"
                        title={
                          <Space wrap size={8}>
                            <span>{definition.title}</span>
                            <Tag color={customAsset ? 'blue' : 'default'}>
                              {customAsset
                                ? t('brandingPage.customAsset')
                                : t('brandingPage.defaultAsset')}
                            </Tag>
                          </Space>
                        }
                      >
                        <BrandAssetThumb
                          definition={definition}
                          previewURL={previewURL}
                          customAsset={Boolean(customAsset)}
                          busy={busySlot === definition.slot}
                          disabled={busySlot !== null}
                          labels={{
                            title: t('brandingPage.cropTitle', { title: definition.title }),
                            ok: t('brandingPage.cropConfirm'),
                            cancel: t('brandingPage.cancel'),
                            reset: t('brandingPage.cropReset')
                          }}
                          onUpload={(file) => {
                            void uploadAsset(definition, file as File);
                            return false;
                          }}
                        />
                        <Text type="secondary" className="branding-asset-hint">
                          {t(`brandingPage.${assetHintKey(definition.slot)}`)}
                        </Text>
                        {customAsset ? (
                          <Popconfirm
                            title={t('brandingPage.resetConfirmTitle')}
                            description={t('brandingPage.resetConfirmDescription')}
                            okText={t('brandingPage.resetImage')}
                            cancelText={t('brandingPage.cancel')}
                            okButtonProps={{ danger: true }}
                            onConfirm={() => resetAsset(definition.slot)}
                          >
                            <Button
                              danger
                              icon={<RotateCcw size={15} />}
                              loading={busySlot === definition.slot}
                              disabled={busySlot !== null}
                            >
                              {t('brandingPage.resetImage')}
                            </Button>
                          </Popconfirm>
                        ) : null}
                      </ProCard>
                    );
                  })}
                </div>
              </FormSection>
            </ProForm>

            {dirty ? (
              <FooterToolbar>
                <Button icon={<RotateCcw size={16} />} onClick={restoreSaved}>
                  {t('brandingPage.restoreSaved')}
                </Button>
                <Button
                  type="primary"
                  icon={<Save size={16} />}
                  loading={updateMutation.isPending}
                  onClick={() => void saveProfile()}
                >
                  {t('brandingPage.saveApply')}
                </Button>
              </FooterToolbar>
            ) : null}
          </>
        )}
      </QueryState>
    </ProPageContainer>
  );
}

const LOCALE_OPTIONS = [
  { value: 'zh-CN', label: '简体中文' },
  { value: 'zh-TW', label: '繁體中文' },
  { value: 'en-US', label: 'English' },
  { value: 'ja-JP', label: '日本語' },
  { value: 'ko-KR', label: '한국어' }
];

function BrandAssetThumb({
  definition,
  previewURL,
  customAsset,
  busy,
  disabled,
  labels,
  onUpload
}: {
  definition: AssetDefinition;
  previewURL: string;
  customAsset: boolean;
  busy: boolean;
  disabled: boolean;
  labels: BrandingCropLabels;
  onUpload: NonNullable<BrandingAssetCropUploadProps['beforeUpload']>;
}) {
  const { t } = useTranslation();
  const [previewOpen, setPreviewOpen] = useState(false);

  return (
    <div className={`branding-asset-thumb${definition.darkPreview ? ' is-dark' : ''}`}>
      <Image
        src={previewURL}
        alt={t('brandingPage.previewAlt', { title: definition.title })}
        preview={{ open: previewOpen, onOpenChange: setPreviewOpen, mask: null }}
      />
      <div className="branding-asset-thumb-mask">
        <Button
          type="text"
          icon={<Eye size={16} />}
          aria-label={t('brandingPage.previewAlt', { title: definition.title })}
          onClick={() => setPreviewOpen(true)}
        />
        <BrandingAssetCropUpload
          slot={definition.slot}
          accept={definition.accept}
          labels={labels}
          disabled={disabled}
          beforeUpload={onUpload}
        >
          <Button type="text" icon={<UploadIcon size={16} />} loading={busy} disabled={disabled}>
            {customAsset ? t('brandingPage.assetHoverUpdate') : t('brandingPage.assetHoverUpload')}
          </Button>
        </BrandingAssetCropUpload>
      </div>
    </div>
  );
}

function assetHintKey(
  slot: BrandingAssetSlot
):
  | 'assetLogoDescription'
  | 'assetLogoDarkDescription'
  | 'assetMarkDescription'
  | 'assetFaviconDescription' {
  switch (slot) {
    case 'logo_dark':
      return 'assetLogoDarkDescription';
    case 'logo_mark':
      return 'assetMarkDescription';
    case 'favicon':
      return 'assetFaviconDescription';
    case 'logo':
    default:
      return 'assetLogoDescription';
  }
}

function profileToForm(profile: BrandingProfile): BrandingFormValues {
  const request = profileToUpdateRequest(profile);
  const { loginStoryLines, ...rest } = request;
  return {
    ...rest,
    loginStoryText: loginStoryLines.join('\n')
  };
}

function formToRequest(values: BrandingFormValues): UpdateBrandingProfileRequest {
  const { loginStoryText, ...rest } = values;
  return {
    ...rest,
    loginStoryLines: storyLinesFromText(loginStoryText)
  };
}

function storyLinesFromText(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function urlRules(t: TFunction) {
  return [
    { type: 'url' as const, message: t('brandingPage.urlInvalid') },
    { pattern: /^https?:\/\//i, message: t('brandingPage.urlInvalid') }
  ];
}

function isFormValidationError(reason: unknown): boolean {
  return typeof reason === 'object' && reason !== null && 'errorFields' in reason;
}

function brandingErrorMessage(
  reason: unknown,
  operation: 'save' | 'upload' | 'reset',
  t: TFunction
): string {
  if (reason instanceof ApiError) {
    if (reason.status === 413) return t('brandingPage.uploadTooLarge');
    if (reason.status === 415) return t('brandingPage.uploadUnsupported');
    const detail = reason.message.trim().toLowerCase();
    if (detail.includes('dimensions')) return t('brandingPage.uploadDimensionsExceeded');
    if (detail.includes('not supported') || detail.includes('malformed')) {
      return t('brandingPage.uploadUnsupported');
    }
    if (detail.includes('too large') || detail.includes('byte limit')) {
      return t('brandingPage.uploadTooLarge');
    }
    if (reason.message.trim()) return reason.message;
  }
  if (operation === 'upload') return t('brandingPage.uploadError');
  if (operation === 'reset') return t('brandingPage.resetError');
  return t('brandingPage.saveError');
}
