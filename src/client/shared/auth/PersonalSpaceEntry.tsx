import { useEffect, useRef, useState } from 'react';
import { Button, Form, Input, Modal } from 'antd';
import { apiCommand, apiGet, ApiError } from '../api';
import { prepareWorkContextChange, enterPersonalWorkspace } from './workContextNavigation';

type Mode = 'create' | 'enter';
function failureCode(error: unknown): string | undefined {
  return error instanceof ApiError
    ? (error.body as { code?: string } | undefined)?.code
    : undefined;
}

export function PersonalSpaceEntry({
  label = '设置个人空间',
  beforeNavigate
}: {
  label?: string;
  beforeNavigate?: () => boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="text" onClick={() => setOpen(true)}>
        {label}
      </Button>
      {open ? (
        <PersonalSpaceDialog onClose={() => setOpen(false)} beforeNavigate={beforeNavigate} />
      ) : null}
    </>
  );
}

function PersonalSpaceDialog({
  onClose,
  beforeNavigate
}: {
  onClose: () => void;
  beforeNavigate?: () => boolean;
}) {
  const [mode, setMode] = useState<Mode>('create');
  const [independent, setIndependent] = useState<boolean>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const working = useRef(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void (async () => {
      try {
        await apiGet('/api/v1/account/profile', { tolerate401: true });
        // Independent authentication may exist without a personal space after deletion.
        const result = await apiGet<{ contexts: { kind: string; state: string }[] }>(
          '/api/v1/account/contexts'
        );
        if (active) {
          setIndependent(true);
          setMode(
            result.contexts.some((item) => item.kind === 'personal' && item.state === 'active')
              ? 'enter'
              : 'create'
          );
        }
      } catch (cause) {
        if (!active) return;
        if (failureCode(cause) === 'account_authentication_required') setIndependent(false);
        else setError('无法读取账号状态，请重试。');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [retry]);

  async function submit() {
    if (working.current || loading || independent === undefined) return;
    if (
      !independent &&
      (!password ||
        (mode === 'create' &&
          (!currentPassword ||
            password.length < 8 ||
            password !== confirmation ||
            password === currentPassword)))
    ) {
      setError(
        mode === 'enter'
          ? '请输入个人账号密码。'
          : '请填写当前密码，并设置至少 8 位、不同于组织密码的个人密码，两次输入须一致。'
      );
      return;
    }
    // Run this before the POST: successful enrollment changes the HttpOnly cookie.
    if ((beforeNavigate && !beforeNavigate()) || !prepareWorkContextChange()) {
      setError('当前内容尚未保存，或附件仍在上传。请返回会话处理后再进入个人空间。');
      return;
    }
    working.current = true;
    setBusy(true);
    setError('');
    try {
      await apiCommand(
        '/api/v1/account/personal-space' + (mode === 'enter' ? '/enter' : ''),
        independent ? {} : mode === 'enter' ? { password } : { currentPassword, password },
        { tolerate401: true }
      );
      enterPersonalWorkspace();
    } catch (cause) {
      if (failureCode(cause) === 'personal_space_exists') {
        setMode('enter');
        setPassword('');
        setConfirmation('');
        setCurrentPassword('');
        setError('你已有个人空间，请使用个人账号密码进入。');
      } else if (failureCode(cause) === 'personal_space_required') {
        setMode('create');
        setError('当前账号尚无个人空间，请先创建。');
      } else {
        setError(cause instanceof Error ? cause.message : '操作失败，请重试。');
      }
      working.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title={mode === 'create' ? '创建个人空间' : '进入个人空间'}
      onCancel={() => {
        if (!busy) onClose();
      }}
      onOk={() => void submit()}
      okText={mode === 'create' ? '创建并进入' : '进入个人空间'}
      cancelText="取消"
      confirmLoading={busy}
      closable={!busy}
      mask={{ closable: !busy }}
      cancelButtonProps={{ disabled: busy }}
      okButtonProps={{ disabled: loading || independent === undefined }}
    >
      <p>
        个人空间用于管理独立的个人资源，不是使用项目的前提。原空间的会话、文档和未发送内容会保留。
      </p>
      {loading ? <p role="status">正在读取账号状态…</p> : null}
      {independent === false ? (
        <Form layout="vertical" onFinish={() => void submit()}>
          {mode === 'create' ? (
            <Form.Item label="当前组织账号密码">
              <Input.Password
                aria-label="当前组织账号密码"
                autoComplete="current-password"
                maxLength={256}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                disabled={busy}
              />
            </Form.Item>
          ) : null}
          <Form.Item label={mode === 'create' ? '设置个人账号密码' : '个人账号密码'}>
            <Input.Password
              aria-label="个人账号密码"
              autoComplete={mode === 'create' ? 'new-password' : 'current-password'}
              maxLength={256}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
            />
          </Form.Item>
          {mode === 'create' ? (
            <Form.Item label="确认个人账号密码">
              <Input.Password
                aria-label="确认个人账号密码"
                autoComplete="new-password"
                maxLength={256}
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
                disabled={busy}
              />
            </Form.Item>
          ) : null}
          <Button
            type="text"
            disabled={busy}
            onClick={() => {
              setMode(mode === 'create' ? 'enter' : 'create');
              setPassword('');
              setConfirmation('');
              setCurrentPassword('');
              setError('');
            }}
          >
            {mode === 'create' ? '已有个人空间？进入' : '还没有个人空间？创建'}
          </Button>
        </Form>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      {!loading && independent === undefined ? (
        <Button type="text" onClick={() => setRetry((value) => value + 1)}>
          重试
        </Button>
      ) : null}
    </Modal>
  );
}
