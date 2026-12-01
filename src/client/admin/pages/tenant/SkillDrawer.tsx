import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import {
  Alert,
  App,
  Button,
  Input,
  ListItemButton,
  Modal,
  QueryState,
  Select
} from '@keeco/components/basic';
import { tenantSkillsApi } from '@keeco/plugins/skills/client/api/endpoints';
import {
  useRevokeTenantSkillRevision,
  useTenantSkillRevision
} from '@keeco/plugins/skills/client/hooks/skills';
import { SkillProfileEditor } from '@keeco/plugins/skills/client/SkillProfileEditor';
import SkillRevisionEditorModal from '@keeco/plugins/skills/client/SkillRevisionEditorModal';
import {
  type ApiError,
  type SkillManifestView,
  type TenantSkillRevisionView,
  type TenantSkillView
} from '@keeco/shared/api';
import { useAssetDisplay } from '@keeco/shared/assetLocalization';
import { formatActivityDateTime, formatFullDateTime } from '@keeco/shared/format';
import { queryKeys } from '@keeco/shared/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { useLocation, useSearchParams } from 'react-router-dom';
import remarkGfm from 'remark-gfm';
import { skillFiles, skillOrigins, skillSourceOwner, skillStates } from './skillCatalog';

export default function SkillDetail({ skillId, onBack }: { skillId: string; onBack: () => void }) {
  const display = useAssetDisplay();
  const query = useQuery<TenantSkillView, ApiError>({
    queryKey: [...queryKeys.tenantSkills.skills, 'detail', skillId],
    queryFn: () => tenantSkillsApi.getSkill(skillId),
    select: display
  });
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [skillId]);
  return (
    <>
      <header className="keeco-skill-header">
        <Button color="primary" onClick={onBack}>
          返回技能列表
        </Button>
        <h1 tabIndex={-1} ref={heading}>
          {query.data?.name ?? '技能详情'}
        </h1>
      </header>
      <QueryState
        isLoading={query.isLoading}
        error={query.error}
        data={query.data}
        isEmpty={() => false}
        onRetry={() => query.refetch()}
      >
        {(skill) => <SkillContent skill={skill} />}
      </QueryState>
    </>
  );
}

function SkillContent({ skill }: { skill: TenantSkillView }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [editorOpen, setEditorOpen] = useState(false);
  const [revoking, setRevoking] = useState<TenantSkillRevisionView | null>(null);
  const [reason, setReason] = useState('');
  const [customReason, setCustomReason] = useState('');
  const reasonCode = reason === 'custom' ? customReason.trim() : reason;
  const validReason = /^[a-z][a-z0-9_.-]{0,127}$/.test(reasonCode);
  const revoke = useRevokeTenantSkillRevision();
  const pinned = params.get('revision');
  const history = useQuery<Pick<TenantSkillRevisionView, 'id' | 'revisionNumber'>[], ApiError>({
    queryKey: [...queryKeys.tenantSkills.skills, 'history', skill.id],
    queryFn: async () => (await tenantSkillsApi.listSkillRevisions(skill.id)).data,
    enabled: skill.latestRevisionNumber > 1 || !!pinned
  });
  const id = pinned ?? skill.latestRevisionId;
  const member = id === skill.latestRevisionId || history.data?.some((r) => r.id === id);
  const revision = useTenantSkillRevision(member ? id : undefined);
  const current = revision.data?.skillId === skill.id ? revision.data : undefined;
  const [refreshing, setRefreshing] = useState(false);
  const versions = (history.data ?? []).toSorted((a, b) => b.revisionNumber - a.revisionNumber);
  const latest = !pinned || pinned === skill.latestRevisionId;
  const owner = skillSourceOwner(skill);
  const timestamp = latest ? skill.updatedAt : current?.createdAt;
  function select(key: 'revision' | 'file', value?: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === 'revision') next.delete('file');
    setParams(next, { replace: true, state: location.state });
  }
  async function refresh() {
    setRefreshing(true);
    try {
      await qc.invalidateQueries({ queryKey: queryKeys.tenantSkills.skills });
    } finally {
      setRefreshing(false);
    }
  }
  async function confirmRevoke() {
    if (!revoking || !validReason || revoke.isPending) return;
    try {
      await revoke.mutateAsync({ revisionId: revoking.id, reasonCode });
      setRevoking(null);
      void message.success('内容版本已停用');
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '停用失败，请重试');
    }
  }
  return (
    <>
      <div className="keeco-skill-actions keeco-skill-detail-actions">
        <Button color="primary" loading={refreshing} onClick={() => void refresh()}>
          刷新
        </Button>
        {skill.canManage && (
          <>
            {current && (
              <Button
                variant="outlined"
                danger
                disabled={current.revoked}
                onClick={() => {
                  setReason('');
                  setCustomReason('');
                  setRevoking(current);
                }}
              >
                停用此版本
              </Button>
            )}
            <Button
              type="primary"
              disabled={skill.status !== 'active' || !latest}
              onClick={() => setEditorOpen(true)}
            >
              编辑内容
            </Button>
          </>
        )}
      </div>
      <div className="keeco-skill-meta">
        {skill.status === 'archived' && <span>已归档</span>}
        {current && <span>{current.revoked ? '已停用' : skillStates[current.status]}</span>}
        {versions.length > 1 ? (
          <Select
            aria-label="内容版本"
            size="small"
            variant="borderless"
            value={id}
            options={versions.map((r) => ({ value: r.id, label: '内容版本 ' + r.revisionNumber }))}
            onChange={(value) =>
              select('revision', value === skill.latestRevisionId ? undefined : value)
            }
          />
        ) : (
          current && <span>内容版本 {current.revisionNumber}</span>
        )}
        <span>
          {skillOrigins[skill.origin ?? 'unrecorded']}
          {owner && ' · ' + owner}
        </span>
        {skill.canManage === false && <span>只读</span>}
        <time dateTime={timestamp} title={formatFullDateTime(timestamp)}>
          {latest ? '更新于' : '版本创建于'} {formatActivityDateTime(timestamp)}
        </time>
      </div>
      {history.error && (
        <Alert
          type="error"
          title="版本列表读取失败"
          action={<Button onClick={() => void history.refetch()}>重试</Button>}
        />
      )}
      <QueryState
        isLoading={revision.isLoading || (!!pinned && history.isLoading)}
        error={revision.error}
        data={current}
        isEmpty={() => false}
        emptyDescription={pinned ? '此技能中没有该版本' : '该技能还没有正文'}
        emptyActions={pinned && <Button onClick={() => select('revision')}>查看最新版本</Button>}
        onRetry={() => revision.refetch()}
      >
        {(data) =>
          data.revoked ? (
            <Alert type="warning" title="此版本已停用" />
          ) : data.manifest ? (
            <SkillReader
              key={data.id}
              revisionId={data.id}
              manifest={data.manifest}
              filePath={params.get('file')}
              selectFile={(path) => select('file', path)}
            />
          ) : (
            <Alert type="info" title="当前版本尚无可读正文" />
          )
        }
      </QueryState>
      {skill.canManage && (
        <footer>
          <SkillProfileEditor skill={skill} />
        </footer>
      )}
      <SkillRevisionEditorModal
        skill={skill}
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
      />
      <Modal
        title={'停用内容版本 ' + (revoking?.revisionNumber ?? '')}
        open={!!revoking}
        overlaySize="standard"
        okText="停用此版本"
        okButtonProps={{ danger: true, disabled: !validReason }}
        cancelText="取消"
        confirmLoading={revoke.isPending}
        onCancel={() => {
          if (!revoke.isPending) setRevoking(null);
        }}
        onOk={() => void confirmRevoke()}
      >
        <StatusNotice as="p" tone="warning">
          停用后，新的运行无法选用此版本。已启动的运行继续使用原有快照。
        </StatusNotice>
        <label className="keeco-skill-reason">
          停用原因
          <Select
            aria-label="停用原因"
            value={reason || undefined}
            placeholder="选择原因"
            disabled={revoke.isPending}
            onChange={setReason}
            options={[
              { value: 'outdated', label: '内容已过时' },
              { value: 'incorrect', label: '内容有误' },
              { value: 'security', label: '存在安全风险' },
              { value: 'custom', label: '自定义原因代码' }
            ]}
          />
        </label>
        {reason === 'custom' && (
          <label className="keeco-skill-reason">
            原因代码
            <Input
              value={customReason}
              disabled={revoke.isPending}
              maxLength={128}
              aria-describedby="skill-reason-format"
              onChange={(e) => setCustomReason(e.target.value)}
            />
            <small id="skill-reason-format">
              以小写字母开头，可包含小写字母、数字、点、下划线或连字符。
            </small>
          </label>
        )}
      </Modal>
    </>
  );
}

function SkillReader({
  revisionId,
  manifest,
  filePath,
  selectFile
}: {
  revisionId: string;
  manifest: SkillManifestView;
  filePath: string | null;
  selectFile: (path: string) => void;
}) {
  const files = skillFiles(manifest);
  const selected = filePath === null ? files[0] : files.find((f) => f.path === filePath);
  const digest = selected?.digest;
  const body = useQuery<string, ApiError>({
    queryKey: [...queryKeys.tenantSkills.skills, 'file', revisionId, digest],
    queryFn: () => tenantSkillsApi.readSkillAsset(digest!, revisionId),
    retry: false,
    enabled: !!digest
  });
  return (
    <section className="keeco-skill-reader">
      <nav className="keeco-skill-files" aria-label="技能文件">
        <h2>文件</h2>
        {files.map((file) => (
          <ListItemButton
            key={file.path}
            aria-current={file.path === selected?.path ? 'true' : undefined}
            onClick={() => selectFile(file.path)}
          >
            {file.path}
            <small>{file.label}</small>
          </ListItemButton>
        ))}
      </nav>
      <label className="keeco-skill-mobile-file">
        当前文件
        <Select
          aria-label="当前文件"
          placeholder="选择文件"
          value={selected?.path}
          options={files.map((f) => ({ value: f.path, label: f.path + ' · ' + f.label }))}
          onChange={selectFile}
        />
      </label>
      <article className="keeco-skill-body" aria-label="文件正文">
        {selected && <h2>{selected.path}</h2>}
        <QueryState
          isLoading={body.isLoading}
          error={body.error}
          data={selected?.inline ?? body.data}
          isEmpty={() => false}
          emptyDescription={selected ? '文件正文不可用' : '此版本中没有该文件'}
          onRetry={() => body.refetch()}
        >
          {(content) =>
            selected?.markdown ? (
              <div className="keeco-skill-markdown">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
              </div>
            ) : (
              <pre>{content}</pre>
            )
          }
        </QueryState>
      </article>
    </section>
  );
}
