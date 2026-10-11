import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Input, Modal } from 'antd';
import { Heart, ArrowUpRight } from 'lucide-react';
import { personalCompanionApi, type PersonalCompanion } from './personalCompanionApi';
import { createSessionDraft } from './sessionApi';
import './personalCompanion.css';

export function PersonalCompanionPanel({ sessionId }: { sessionId: string }) {
  const navigate = useNavigate();
  const [companion, setCompanion] = useState<PersonalCompanion>();
  const [links, setLinks] = useState<{ id: string; title: string }[]>([]);
  const [error, setError] = useState('');
  const [greeting, setGreeting] = useState('');
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [creating, setCreating] = useState(false);
  const attempt = useRef<{ text: string; token: string } | undefined>(undefined);
  const working = useRef(false);
  useEffect(() => {
    let active = true;
    const visit = () => {
      void personalCompanionApi
        .visit(Intl.DateTimeFormat().resolvedOptions().timeZone)
        .then((result) => {
          if (active) setGreeting(result.greeting.text);
        })
        .catch(() => {
          /* The conversation remains usable when the greeting is unavailable. */
        });
    };
    visit();
    const visible = () => {
      if (document.visibilityState === 'visible') visit();
    };
    window.addEventListener('focus', visit);
    document.addEventListener('visibilitychange', visible);
    return () => {
      active = false;
      window.removeEventListener('focus', visit);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [sessionId, reload]);
  useEffect(() => {
    let active = true;
    void personalCompanionApi
      .read()
      .then((result) => {
        if (!active || result.companion?.sessionId !== sessionId) return;
        setCompanion(result.companion);
        setLinks(result.handoffs);
        setError('');
      })
      .catch(() => {
        if (active) setError('交心设置读取失败，请重试。');
      });
    return () => {
      active = false;
    };
  }, [sessionId, reload]);
  async function configure(autoRemember: boolean) {
    if (!companion || saving) return;
    setSaving(true);
    try {
      setCompanion(
        (await personalCompanionApi.configure(autoRemember, companion.revision)).companion
      );
      setError('');
    } catch {
      setError('设置未保存，请重新读取后重试。');
    } finally {
      setSaving(false);
    }
  }
  async function handoff() {
    if (working.current || !text.trim()) return;
    working.current = true;
    setCreating(true);
    try {
      if (!attempt.current)
        attempt.current = {
          text: text.trim(),
          token: (await createSessionDraft()).submissionToken
        };
      const result = await personalCompanionApi.handoff(
        attempt.current.text,
        attempt.current.token
      );
      navigate(`/session/${encodeURIComponent(result.sessionId)}`);
    } catch {
      setError('创建结果未确认，请重试。');
    } finally {
      working.current = false;
      setCreating(false);
    }
  }
  return (
    <section className="personal-companion-panel" aria-label="交心">
      {greeting ? (
        <div className="personal-companion-greeting">
          <Heart size={20} aria-hidden />
          <div>
            <p>{greeting}</p>
          </div>
        </div>
      ) : null}
      <div className="personal-companion-actions">
        <Link className="sess-text-button" to="/memory?section=personal">
          个人记忆
        </Link>
        <button type="button" className="sess-text-button" onClick={() => setOpen(true)}>
          新建普通会话 <ArrowUpRight size={14} aria-hidden />
        </button>
      </div>
      {companion ? (
        <label className="personal-companion-policy">
          <input
            type="checkbox"
            checked={companion.autoRemember}
            disabled={saving}
            onChange={(event) => void configure(event.target.checked)}
          />
          自动更新个人记忆
        </label>
      ) : null}
      {links.length ? (
        <details>
          <summary>关联会话 · {links.length}</summary>
          <ul>
            {links.map((link) => (
              <li key={link.id}>
                <Link to={`/session/${encodeURIComponent(link.id)}`}>
                  {link.title || '新的会话'}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {error ? (
        <p role="alert">
          {error}{' '}
          <button className="sess-text-button" onClick={() => setReload((value) => value + 1)}>
            重新读取
          </button>
        </p>
      ) : null}
      <Modal
        open={open}
        title="新建普通会话"
        okText={attempt.current ? '重试并打开' : '新建并打开'}
        cancelText="取消"
        cancelButtonProps={{ type: 'text', disabled: creating }}
        confirmLoading={creating}
        okButtonProps={{ disabled: !text.trim() }}
        onOk={() => void handoff()}
        onCancel={() => {
          if (!creating) setOpen(false);
        }}
      >
        <p>任务摘要会带入新会话。</p>
        <Input.TextArea
          aria-label="任务摘要"
          rows={5}
          maxLength={10000}
          value={text}
          disabled={creating || !!attempt.current}
          onChange={(event) => setText(event.target.value)}
          placeholder="任务摘要"
        />
        {error ? <p role="alert">{error}</p> : null}
      </Modal>
    </section>
  );
}
