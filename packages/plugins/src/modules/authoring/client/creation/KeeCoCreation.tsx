import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import { Button, Select } from '@keeco/components/basic';
import { ViewTabs } from '@keeco/components/basic/ViewTabs';
import { MultilineInput } from '@keeco/components/basic/TextFields';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { apiCommand, apiGet } from '@keeco/shared/api/client';
import { ApiError } from '@keeco/shared/api/errors';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  keecoCreationKinds,
  type KeeCoCreationKind,
  type KeeCoCreationCandidate,
  type KeeCoCreationMemberTarget,
  type KeeCoCreationRelease,
  type KeeCoCreationSource
} from '@keeco/contracts';
import { creationEndpoint as prefix, useCreationCandidate } from './api';
import './KeeCoCreation.css';

const labels = {
  Skill: '技能',
  Agent: '智能体',
  Plugin: 'KeeCo 插件',
  Workflow: '工作流'
} as const;
const manifest = 'keeco.yaml';

function problem(error: unknown, language: string) {
  const body =
    error instanceof ApiError
      ? (error.body as { error?: { message?: string; code?: string } })
      : undefined;
  return body?.error?.message ?? copy('操作未完成，请重试。', {}, language);
}

function CandidateReview({
  candidate,
  language,
  onTarget
}: {
  candidate: KeeCoCreationCandidate;
  language: string;
  onTarget(target: KeeCoCreationMemberTarget): void;
}) {
  const [path, setPath] = useState(manifest);
  const [wholePackage, setWholePackage] = useState(false);
  const scoped = !wholePackage && candidate.memberChange;
  const changes = scoped ? scoped.changes : candidate.changes;
  const change = changes.find((entry) => entry.path === path);
  const file = candidate.files.find((entry) => entry.path === path);
  const paths = [...new Set([manifest, ...changes.map((entry) => entry.path)])];
  const changedMember = candidate.members.find(
    (member) => member.key === candidate.memberChange?.memberKey
  );
  return (
    <section className="keeco-creation-review">
      <dl className="keeco-creation-facts">
        <div>
          <dt>{copy('资源类型', {}, language)}</dt>
          <dd>{copy(labels[candidate.kind], {}, language)}</dd>
        </div>
        <div>
          <dt>{copy('校验', {}, language)}</dt>
          <dd>{copy('清单和包结构通过', {}, language)}</dd>
        </div>
        {candidate.operations.length > 0 && (
          <div>
            <dt>{copy('操作', {}, language)}</dt>
            <dd>{candidate.operations.join(' · ')}</dd>
          </div>
        )}
        {candidate.dependencies.length > 0 && (
          <div>
            <dt>{copy('依赖', {}, language)}</dt>
            <dd>{candidate.dependencies.join(' · ')}</dd>
          </div>
        )}
        {candidate.permissions.length > 0 && (
          <div>
            <dt>{copy('权限', {}, language)}</dt>
            <dd>
              <ul>
                {candidate.permissions.map((permission, index) => (
                  <li key={index}>{permission}</li>
                ))}
              </ul>
            </dd>
          </div>
        )}
      </dl>
      {candidate.kind === 'Plugin' && (
        <div className="keeco-creation-members">
          <h3>{copy('包内结构', {}, language)}</h3>
          <PackageMembers
            candidate={candidate}
            owner={null}
            language={language}
            onTarget={onTarget}
          />
        </div>
      )}
      {changedMember && (
        <>
          <p className="keeco-creation-target">
            {copy(
              candidate.memberChange?.mode === 'create' ? '已添加 {{name}}' : '已改进 {{name}}',
              { name: changedMember.title },
              language
            )}
          </p>
          <ViewTabs
            id="keeco-creation-diff-scope"
            label={copy('改动范围', {}, language)}
            value={wholePackage ? 'package' : 'member'}
            appearance="segmented"
            items={[
              { key: 'member', label: copy('本次改动', {}, language) },
              { key: 'package', label: copy('整包改动', {}, language) }
            ]}
            onChange={(value) => {
              setWholePackage(value === 'package');
              setPath(manifest);
            }}
          />
        </>
      )}
      <label className="keeco-creation-field">
        <span>{copy('清单与文件改动', {}, language)}</span>
        <Select
          aria-label={copy('清单与文件改动', {}, language)}
          value={path}
          onChange={setPath}
          options={paths.map((value) => ({ value, label: value }))}
        />
      </label>
      {change?.before !== null && change?.before !== undefined ? (
        <div className="keeco-creation-diff">
          <div>
            <h3>{copy(scoped ? '本次改动前' : '发布版本', {}, language)}</h3>
            <pre>{change.before}</pre>
          </div>
          <div>
            <h3>{copy('候选版本', {}, language)}</h3>
            <pre>{change.after ?? copy('此文件已移除', {}, language)}</pre>
          </div>
        </div>
      ) : (
        <pre className="keeco-creation-preview">
          {change?.after ?? file?.text ?? copy('此文件已移除', {}, language)}
        </pre>
      )}
    </section>
  );
}

function PackageMembers({
  candidate,
  owner,
  language,
  onTarget
}: {
  candidate: KeeCoCreationCandidate;
  owner: string | null;
  language: string;
  onTarget(target: KeeCoCreationMemberTarget): void;
}) {
  const entries = candidate.members.filter((member) => member.owner === owner);
  if (!entries.length) return null;
  return (
    <ul>
      {entries.map((member) => (
        <li key={member.key}>
          <strong>{member.title}</strong>
          {' · '}
          {member.kind in labels
            ? copy(labels[member.kind as KeeCoCreationKind], {}, language)
            : member.kind}
          {member.uses.length > 0 && (
            <span>
              {' · '}
              {copy('依赖', {}, language)} {member.uses.join(' · ')}
            </span>
          )}
          {member.owner && keecoCreationKinds.some((kind) => kind === member.kind) && (
            <Button
              size="small"
              type="text"
              aria-label={copy('改进成员 {{name}}', { name: member.title }, language)}
              onClick={() => onTarget({ mode: 'optimize', memberKey: member.key })}
            >
              {copy('改进', {}, language)}
            </Button>
          )}
          {(member.kind === 'Plugin' || member.kind === 'Agent') && (
            <Button
              size="small"
              type="text"
              aria-label={copy('在 {{name}} 中添加成员', { name: member.title }, language)}
              onClick={() => onTarget({ mode: 'create', parentKey: member.key, kind: 'Skill' })}
            >
              {copy('添加成员', {}, language)}
            </Button>
          )}
          <PackageMembers
            candidate={candidate}
            owner={member.key}
            language={language}
            onTarget={onTarget}
          />
        </li>
      ))}
    </ul>
  );
}

export default function CreationSession({
  sessionId,
  label,
  open,
  onOpenChange
}: {
  sessionId: string;
  label: string;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const language = useInterfaceLanguage();
  const cache = useQueryClient();
  const contentId = useId();
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open) card.current?.scrollIntoView({ block: 'nearest' });
  }, [open]);
  const {
    scope,
    sessionPath,
    queryKey: candidateKey,
    saved
  } = useCreationCandidate(sessionId, open);
  const releaseKey = [...scope, 'releases'];
  const [kind, setKind] = useState<KeeCoCreationKind>('Skill');
  const [optimizing, setOptimizing] = useState(false);
  const [baseId, setBaseId] = useState<string | null>(null);
  const [brief, setBrief] = useState('');
  const [editing, setEditing] = useState<'new' | 'feedback'>();
  const [memberEdit, setMemberEdit] = useState<{
    source: KeeCoCreationCandidate;
    target: KeeCoCreationMemberTarget;
    priorBrief: string;
  }>();
  const [confirmation, setConfirmation] = useState<KeeCoCreationCandidate>();
  const [error, setError] = useState<string>();
  const selectedMember = memberEdit?.source.members.find(
    ({ key }) =>
      key ===
      (memberEdit.target.mode === 'create'
        ? memberEdit.target.parentKey
        : memberEdit.target.memberKey)
  );
  const improving = memberEdit
    ? memberEdit.target.mode === 'optimize'
    : optimizing || editing === 'feedback';
  const candidate = saved.data?.candidate;
  const review = editing || memberEdit ? undefined : candidate;
  const confirming =
    review &&
    confirmation?.id === review.id &&
    confirmation.digest === review.digest &&
    !review.release
      ? confirmation
      : undefined;
  const choosingBase = open && optimizing && !review && editing !== 'feedback' && !memberEdit;
  const releases = useQuery({
    queryKey: releaseKey,
    enabled: choosingBase,
    queryFn: ({ signal }) =>
      apiGet<{ releases: KeeCoCreationRelease[] }>(prefix + '/releases', { signal }),
    retry: false
  });
  const sources = useQuery({
    queryKey: [...scope, 'sources', kind],
    enabled: choosingBase,
    queryFn: ({ signal }) =>
      apiGet<{ sources: KeeCoCreationSource[] }>(`${prefix}/sources?kind=${kind}`, { signal }),
    retry: false
  });
  const selectedPackage = useQuery({
    queryKey: [...scope, 'plugin-baseline', baseId],
    enabled: choosingBase && kind === 'Plugin' && !!baseId,
    queryFn: ({ signal }) =>
      apiGet<KeeCoCreationCandidate>(`${prefix}/baselines/${baseId}`, { signal }),
    retry: false
  });
  const baseReleases = (releases.data?.releases ?? []).filter((release) => release.kind === kind);
  const otherSources = (sources.data?.sources ?? []).filter(
    (source) =>
      !baseReleases.some(
        (release) =>
          release.resourceId === source.resourceId && release.revisionId === source.revisionId
      )
  );
  const baseline = useMutation({
    mutationFn: (source: KeeCoCreationSource) =>
      apiCommand<KeeCoCreationCandidate>(prefix + '/baselines', {
        kind: source.kind,
        resourceId: source.resourceId,
        revisionId: source.revisionId
      }),
    onSuccess(value) {
      cache.setQueryData<{ releases: KeeCoCreationRelease[] }>(releaseKey, (stored) => ({
        releases: value.release
          ? [...(stored?.releases ?? []), value.release]
          : (stored?.releases ?? [])
      }));
      setBaseId(value.id);
    },
    onError: (cause) => setError(problem(cause, language))
  });
  const generate = useMutation({
    mutationFn: () =>
      apiCommand<KeeCoCreationCandidate>(
        sessionPath + '/candidates',
        memberEdit
          ? {
              kind: 'Plugin',
              baseId: memberEdit.source.release ? memberEdit.source.id : memberEdit.source.baseId,
              ...(memberEdit.source.release ? {} : { previousId: memberEdit.source.id }),
              memberTarget: memberEdit.target,
              brief
            }
          : editing === 'feedback' && candidate
            ? { kind: candidate.kind, baseId: candidate.baseId, previousId: candidate.id, brief }
            : { kind, baseId, brief }
      ),
    onSuccess(value) {
      cache.setQueryData(candidateKey, { candidate: value });
      setEditing(undefined);
      setMemberEdit(undefined);
      setBrief('');
    },
    onError: (cause) => setError(problem(cause, language))
  });
  const publish = useMutation({
    mutationFn: (current: KeeCoCreationCandidate) =>
      apiCommand<KeeCoCreationRelease>(`${sessionPath}/candidates/${current.id}/publish`, {
        digest: current.digest
      }),
    onSuccess(release) {
      cache.setQueryData<{ candidate: KeeCoCreationCandidate | null }>(candidateKey, (stored) =>
        stored?.candidate?.id === release.id
          ? { candidate: { ...stored.candidate, release } }
          : stored
      );
      void cache.invalidateQueries({ queryKey: releaseKey });
      setConfirmation(undefined);
    },
    onError: (cause) => setError(problem(cause, language))
  });
  const busy = baseline.isPending || generate.isPending || publish.isPending;
  const beginMember = (source: KeeCoCreationCandidate, target: KeeCoCreationMemberTarget) => {
    if (busy) return;
    setConfirmation(undefined);
    setMemberEdit({ source, target, priorBrief: brief });
    setBrief('');
    setError(undefined);
  };
  const cancelMember = () => {
    setBrief(memberEdit?.priorBrief ?? '');
    setMemberEdit(undefined);
    setError(undefined);
  };
  const restart = (resource: KeeCoCreationKind, improve: boolean, id: string | null = null) => {
    setKind(resource);
    setOptimizing(improve);
    setBaseId(id);
    setBrief('');
    setEditing('new');
    setError(undefined);
  };
  return (
    <article className="keeco-creation-entry" aria-label={label} ref={card}>
      <header className="keeco-creation-entry-header">
        <Button
          type="text"
          icon={<Sparkles size={16} aria-hidden />}
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => onOpenChange(!open)}
        >
          {candidate?.title ?? label}
          {open ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
        </Button>
        {candidate && (
          <span role={candidate.release ? 'status' : undefined}>
            {candidate.release
              ? `${copy('已发布', {}, language)} · `
              : !open
                ? `${copy('审阅候选', {}, language)} · `
                : ''}
            {candidate.version}
          </span>
        )}
      </header>
      <div className="keeco-creation" id={contentId} hidden={!open}>
        {saved.isPending ? (
          <StatusNotice role="status" tone="loading">
            {copy('加载中…', {}, language)}
          </StatusNotice>
        ) : saved.isError && !candidate ? (
          <StatusNotice role="alert" tone="error">
            {problem(saved.error, language)}{' '}
            <Button onClick={() => void saved.refetch()}>{copy('重试', {}, language)}</Button>
          </StatusNotice>
        ) : (
          <>
            {error && !confirming && (
              <StatusNotice role="alert" tone="error">
                {error}
              </StatusNotice>
            )}
            {review ? (
              <>
                {review.brief && <p className="keeco-creation-request">{review.brief}</p>}
                <CandidateReview
                  key={review.id}
                  candidate={review}
                  language={language}
                  onTarget={(target) => beginMember(review, target)}
                />
                {!confirming && (
                  <footer className="keeco-creation-actions">
                    {review.release ? (
                      <>
                        <Button onClick={() => restart(review.kind, false)}>
                          {copy('新建', {}, language)}
                        </Button>
                        <Button
                          type="primary"
                          onClick={() => restart(review.kind, true, review.id)}
                        >
                          {copy('基于此版本改进', {}, language)}
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          onClick={() => {
                            setError(undefined);
                            setEditing('feedback');
                          }}
                        >
                          {copy(review.memberChange ? '补充整包需求' : '补充需求', {}, language)}
                        </Button>
                        <Button
                          type="primary"
                          onClick={() => {
                            setError(undefined);
                            setConfirmation(review);
                          }}
                        >
                          {copy(review.memberChange ? '确认发布整包' : '确认发布', {}, language)}
                        </Button>
                      </>
                    )}
                  </footer>
                )}
                {confirming && (
                  <section
                    className="keeco-creation-confirmation"
                    aria-label={copy('确认发布', {}, language)}
                  >
                    <p>
                      {copy(
                        '发布 {{name}} · {{version}}？',
                        { name: review.title, version: review.version },
                        language
                      )}
                    </p>
                    {error && (
                      <StatusNotice role="alert" tone="error">
                        {error}
                      </StatusNotice>
                    )}
                    <div className="keeco-creation-actions">
                      <Button
                        disabled={publish.isPending}
                        onClick={() => {
                          setConfirmation(undefined);
                          setError(undefined);
                        }}
                      >
                        {copy('返回审阅', {}, language)}
                      </Button>
                      <Button
                        type="primary"
                        loading={publish.isPending}
                        onClick={() => publish.mutate(confirming)}
                      >
                        {copy('发布', {}, language)}
                      </Button>
                    </div>
                  </section>
                )}
              </>
            ) : (
              <form
                className="keeco-creation-brief"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (busy || !brief.trim() || (choosingBase && !baseId)) return;
                  setError(undefined);
                  generate.mutate();
                }}
              >
                {memberEdit ? (
                  <>
                    <h2>
                      {copy(
                        memberEdit.target.mode === 'create' ? '添加成员' : '改进成员',
                        {},
                        language
                      )}
                    </h2>
                    <p className="keeco-creation-target">
                      {memberEdit.source.title}
                      {selectedMember?.owner && ` · ${selectedMember.title}`}
                    </p>
                    {memberEdit.target.mode === 'create' && (
                      <label className="keeco-creation-field">
                        <span>{copy('资源类型', {}, language)}</span>
                        <Select
                          aria-label={copy('资源类型', {}, language)}
                          virtual={false}
                          value={memberEdit.target.kind}
                          disabled={busy}
                          options={keecoCreationKinds.map((value) => ({
                            value,
                            label: copy(labels[value], {}, language)
                          }))}
                          onChange={(kind) =>
                            setMemberEdit((value) =>
                              value?.target.mode === 'create'
                                ? { ...value, target: { ...value.target, kind } }
                                : value
                            )
                          }
                        />
                      </label>
                    )}
                  </>
                ) : (
                  editing !== 'feedback' && (
                    <>
                      <label className="keeco-creation-field">
                        <span>{copy('资源类型', {}, language)}</span>
                        <Select
                          aria-label={copy('资源类型', {}, language)}
                          virtual={false}
                          value={kind}
                          onChange={(value) => {
                            setKind(value);
                            setBaseId(null);
                            setError(undefined);
                          }}
                          disabled={busy}
                          options={keecoCreationKinds.map((value) => ({
                            value,
                            label: copy(labels[value], {}, language)
                          }))}
                        />
                      </label>
                      <ViewTabs
                        id="keeco-creation-mode"
                        label={copy('创作方式', {}, language)}
                        value={optimizing ? 'improve' : 'new'}
                        appearance="segmented"
                        items={[
                          { key: 'new', label: copy('新建', {}, language) },
                          { key: 'improve', label: copy('改进', {}, language) }
                        ]}
                        onChange={(value) => {
                          if (!busy) {
                            setOptimizing(value === 'improve');
                            setBaseId(null);
                            setError(undefined);
                          }
                        }}
                      />
                      {choosingBase && (
                        <label className="keeco-creation-field">
                          <span>{copy('已发布版本', {}, language)}</span>
                          <Select
                            aria-label={copy('已发布版本', {}, language)}
                            value={baseId ?? undefined}
                            disabled={busy}
                            loading={releases.isPending || sources.isPending}
                            placeholder={copy('选择发布版本', {}, language)}
                            options={[
                              ...baseReleases.map((release) => ({
                                value: release.id,
                                label: `${release.title} · ${release.version}`
                              })),
                              ...otherSources.map((source) => ({
                                value: `source:${source.revisionId}`,
                                label: source.title
                              }))
                            ]}
                            onChange={(id) => {
                              setError(undefined);
                              const source = otherSources.find(
                                (value) => `source:${value.revisionId}` === id
                              );
                              if (source) baseline.mutate(source);
                              else setBaseId(id);
                            }}
                          />
                          {(releases.isError || sources.isError) && (
                            <Button
                              size="small"
                              onClick={() => {
                                void releases.refetch();
                                void sources.refetch();
                              }}
                            >
                              {copy('重试', {}, language)}
                            </Button>
                          )}
                        </label>
                      )}
                      {choosingBase &&
                        kind === 'Plugin' &&
                        baseId &&
                        (selectedPackage.data ? (
                          <div className="keeco-creation-members">
                            <h3>{copy('包内结构', {}, language)}</h3>
                            <PackageMembers
                              candidate={selectedPackage.data}
                              owner={null}
                              language={language}
                              onTarget={(target) => beginMember(selectedPackage.data!, target)}
                            />
                          </div>
                        ) : selectedPackage.isError ? (
                          <StatusNotice role="alert" tone="error">
                            {problem(selectedPackage.error, language)}{' '}
                            <Button size="small" onClick={() => void selectedPackage.refetch()}>
                              {copy('重试', {}, language)}
                            </Button>
                          </StatusNotice>
                        ) : (
                          <StatusNotice role="status" tone="loading">
                            {copy('加载中…', {}, language)}
                          </StatusNotice>
                        ))}
                    </>
                  )
                )}
                <label className="keeco-creation-field">
                  <span>{copy(editing === 'feedback' ? '补充需求' : '需求', {}, language)}</span>
                  <MultilineInput
                    value={brief}
                    onChange={(event) => setBrief(event.target.value)}
                    maxLength={8000}
                    placeholder={copy(
                      improving ? '描述要改进的地方' : '描述你希望它完成的任务',
                      {},
                      language
                    )}
                    rows={5}
                    disabled={generate.isPending}
                  />
                </label>
                {generate.isPending && (
                  <StatusNotice role="status" tone="loading">
                    {copy('正在生成和校验候选…', {}, language)}
                  </StatusNotice>
                )}
                <footer className="keeco-creation-actions">
                  {memberEdit ? (
                    <Button icon={<ArrowLeft size={16} />} disabled={busy} onClick={cancelMember}>
                      {copy('返回', {}, language)}
                    </Button>
                  ) : (
                    candidate && (
                      <Button
                        icon={<ArrowLeft size={16} />}
                        disabled={busy}
                        onClick={() => {
                          setEditing(undefined);
                          setError(undefined);
                        }}
                      >
                        {copy('返回审阅', {}, language)}
                      </Button>
                    )
                  )}
                  <Button
                    type="primary"
                    htmlType="submit"
                    icon={<Sparkles size={16} />}
                    loading={generate.isPending}
                    disabled={busy || !brief.trim() || (choosingBase && !baseId)}
                  >
                    {copy(editing === 'feedback' ? '重新生成候选' : '生成候选', {}, language)}
                  </Button>
                </footer>
              </form>
            )}
          </>
        )}
      </div>
    </article>
  );
}
