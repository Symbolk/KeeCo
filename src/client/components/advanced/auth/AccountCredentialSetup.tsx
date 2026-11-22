import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { SaveButton } from '@keeco/components/basic/Controls';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Form, Input, Modal } from '@keeco/components/basic/index';
import { apiCommand, apiGet, ApiError } from '@keeco/shared/api/index';
import { useAuth } from '@keeco/shared/auth/useCurrentUser';
import { prepareWorkContextChange } from '@keeco/shared/auth/workContextNavigation';

const codeOf = (error: unknown) =>
  error instanceof ApiError ? (error.body as { code?: string } | undefined)?.code : undefined;

/** Legacy organization credentials cannot silently become account credentials. */
export function AccountCredentialSetup() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { user } = useAuth();
  const profile = useQuery({
    queryKey: ['account-credentials', user?.id],
    queryFn: () => apiGet('/api/v1/account/profile', { tolerate401: true }),
    enabled: Boolean(user),
    retry: false
  });
  const [open, setOpen] = useState(false);
  const [existing, setExisting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (codeOf(profile.error) !== 'account_authentication_required') return null;
  const submit = async (values: { currentPassword?: string; password: string }) => {
    if (busy) return;
    if (!prepareWorkContextChange()) {
      setError('请先等待附件上传完成并保存当前草稿。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await apiCommand(
        '/api/v1/account/credentials' + (existing ? '/authenticate' : ''),
        existing
          ? { password: values.password }
          : { currentPassword: values.currentPassword, password: values.password },
        { tolerate401: true }
      );
      // Refresh authentication on this page; no user-selected workspace exists.
      window.location.reload();
    } catch (cause) {
      if (codeOf(cause) === 'personal_space_exists') {
        setExisting(true);
        setError('账号已设置密码，请验证账号密码。');
      } else setError('未能完成账号验证，请检查密码后重试。');
      setBusy(false);
    }
  };
  return (
    <section className="settings-detail-section" aria-label={interfaceCopy('账号密码')}>
      <h3>{interfaceCopy('账号密码')}</h3>
      <Button type="text" onClick={() => setOpen(true)}>
        {interfaceCopy('设置账号密码')}
      </Button>
      <Modal
        open={open}
        destroyOnHidden
        title={existing ? interfaceCopy('验证账号密码') : interfaceCopy('设置账号密码')}
        footer={null}
        closable={!busy}
        mask={{ closable: !busy }}
        onCancel={() => setOpen(false)}
      >
        <Form key={String(existing)} layout="vertical" onFinish={submit}>
          {!existing ? (
            <Form.Item
              name="currentPassword"
              label={interfaceCopy('当前登录密码')}
              rules={[{ required: true }]}
            >
              <Input.Password autoComplete="current-password" disabled={busy} maxLength={256} />
            </Form.Item>
          ) : null}
          <Form.Item
            name="password"
            label={interfaceCopy('账号密码')}
            rules={[{ required: true }, { min: 8 }]}
          >
            <Input.Password
              autoComplete={existing ? 'current-password' : 'new-password'}
              disabled={busy}
              maxLength={256}
            />
          </Form.Item>
          {!existing ? (
            <Form.Item
              name="confirmation"
              label={interfaceCopy('确认账号密码')}
              dependencies={['password']}
              rules={[
                { required: true },
                ({ getFieldValue }) => ({
                  validator: (_, value) =>
                    value === getFieldValue('password')
                      ? Promise.resolve()
                      : Promise.reject(new Error('两次密码不一致'))
                })
              ]}
            >
              <Input.Password autoComplete="new-password" disabled={busy} maxLength={256} />
            </Form.Item>
          ) : null}
          {error ? (
            <StatusNotice as="p" tone="error" role="alert">
              {error}
            </StatusNotice>
          ) : null}
          <SaveButton variant="solid" htmlType="submit" loading={busy}>
            {existing ? interfaceCopy('验证') : interfaceCopy('保存密码')}
          </SaveButton>
          <Button
            type="text"
            disabled={busy}
            onClick={() => {
              setExisting(!existing);
              setError('');
            }}
          >
            {existing ? interfaceCopy('设置新的账号密码') : interfaceCopy('已有账号密码')}
          </Button>
        </Form>
      </Modal>
    </section>
  );
}
