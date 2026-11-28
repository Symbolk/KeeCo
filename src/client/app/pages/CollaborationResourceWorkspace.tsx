import { ContentState } from '@keeco/components/basic/ContentState';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { FilePicker } from '@keeco/components/basic/SpecialFields';
import { SaveButton } from '@keeco/components/basic/Controls';
import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { Alert, App, Button, Form, Input, Modal, Select, Space } from '@keeco/components/basic';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient
} from '@tanstack/react-query';
import { collaborationResourcesApi } from '@keeco/plugins/sessions/client/api/collaborationResources';
import { createClientIdempotencyKey, uploadAgentAttachment } from '@keeco/shared/api';
import { subscribeCollaborationEvents } from '@keeco/plugins/sessions/client/api/collaborationChannel';
import {
  type CollaborationResource,
  type ResourceKind,
  type ResourceSource,
  type SaveResourceRequest
} from '@keeco/shared/api/types/collaborationResources';
import { CollaborationArtifactWorkspace } from './collaborationArtifactWorkspace';
import { CollaborationMaterialWorkspace } from './collaborationKnowledgeWorkspaces';
import {
  artifactStatusLabels,
  artifactTypeFilters,
  classifyArtifactType
} from './collaborationArtifactView';
import { resourceArtifact, resourceReference } from './collaborationResourceModel';
import './CollaborationResourceWorkspace.css';

type Props = ComponentProps<typeof CollaborationArtifactWorkspace> & {
  kind: ResourceKind;
  collaborationId: string;
};

/** Production data comes exclusively from the durable catalog. The design demo
 * continues to mount its explicitly selected DEV fixture outside this component. */
export function CollaborationResourceWorkspace(props: Props) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  // A workspace change must discard the old catalog placeholder and open editor together.
  return (
    <ScopedCollaborationResourceWorkspace
      key={JSON.stringify([props.collaborationId, props.kind])}
      {...props}
    />
  );
}

function ScopedCollaborationResourceWorkspace({ kind, ...props }: Props) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const cid = props.collaborationId;
  const qc = useQueryClient();
  const { message } = App.useApp();
  const [search, setSearch] = useState('');
  const [editor, setEditor] = useState<CollaborationResource | 'new'>();
  const key = useMemo(() => ['collaboration-resources', cid, kind, search], [cid, kind, search]);
  const query = useInfiniteQuery({
    queryKey: key,
    initialPageParam: 0,
    placeholderData: keepPreviousData,
    queryFn: ({ pageParam }) => collaborationResourcesApi.list(cid, kind, pageParam, search),
    getNextPageParam: (last, pages) =>
      last.hasMore ? pages.reduce((n, p) => n + p.data.length, 0) : undefined
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['collaboration-resources', cid] });
  const sourceRuns = [
    ...new Set(props.items.map((item) => item.runId).filter((id): id is string => Boolean(id)))
  ].sort();
  const reconciliationKey = JSON.stringify([cid, kind, sourceRuns]);
  const observedReconciliation = useRef('');
  const reconcile = useMutation({
    mutationFn: async ({
      collaborationId,
      runIds
    }: {
      collaborationId: string;
      runIds: string[];
    }) => {
      for (let offset = 0; offset < runIds.length; offset += 16) {
        await collaborationResourcesApi.reconcile(
          collaborationId,
          runIds.slice(offset, offset + 16)
        );
      }
    },
    onSuccess: (_, request) =>
      qc.invalidateQueries({ queryKey: ['collaboration-resources', request.collaborationId] })
  });
  const reconcileRuns = reconcile.mutate;
  useEffect(() => {
    if (
      kind !== 'artifact' ||
      !sourceRuns.length ||
      observedReconciliation.current === reconciliationKey
    )
      return;
    observedReconciliation.current = reconciliationKey;
    reconcileRuns({ collaborationId: cid, runIds: sourceRuns });
  }, [reconciliationKey, kind, cid, sourceRuns, reconcileRuns]);
  useEffect(
    () =>
      subscribeCollaborationEvents(
        cid,
        (event) => {
          if (event.type === 'collaboration.resource.updated')
            void qc.invalidateQueries({ queryKey: ['collaboration-resources', cid] });
        },
        () => {
          void qc.invalidateQueries({ queryKey: ['collaboration-resources', cid] });
        }
      ),
    [cid, qc]
  );
  const records = query.data?.pages.flatMap((page) => page.data) ?? [];
  const resources = [...new Map(records.map((r) => [r.id, r])).values()];
  const manage = (id: string) => setEditor(resources.find((r) => r.id === id));
  const names = Object.fromEntries(
    (props.collaborators ?? []).flatMap((m) => [
      [m.id, m.name],
      ...(m.principal?.id ? [[m.principal.id, m.name]] : [])
    ])
  );
  const artifacts = resources.map((r) => {
    const item = resourceArtifact(r, names);
    const matter = props.matters?.find((m) => m.matter.matterId === r.matterId)?.matter;
    if (matter)
      item.matter = {
        matterId: matter.matterId,
        title: matter.title,
        state: matter.state,
        relation: 'produced_by'
      };
    return item;
  });
  const [collecting, setCollecting] = useState(false);
  async function collectExisting() {
    setCollecting(true);
    try {
      for (const item of props.items) {
        const source: ResourceSource | undefined =
          item.officeDocumentId && item.officeDocumentVersion && item.officeDocumentDigest
            ? {
                kind: 'document',
                id: item.officeDocumentId,
                version: item.officeDocumentVersion,
                digest: item.officeDocumentDigest,
                name: item.title
              }
            : item.attachment
              ? {
                  kind: 'attachment',
                  id: item.attachment.id,
                  version: 1,
                  digest: item.attachment.contentDigest,
                  name: item.attachment.name
                }
              : undefined;
        if (
          !source ||
          resources.some((r) => r.source.id === source.id && r.source.kind === source.kind)
        )
          continue;
        await collaborationResourcesApi.save({
          collaborationId: cid,
          requestId: `collect:${kind}:${source.kind}:${source.id}:${source.version}`.slice(0, 128),
          expectedRevision: 0,
          kind,
          type: classifyArtifactType(item),
          title: item.title,
          summary: item.summary ?? '',
          status: kind === 'material' ? 'completed' : 'in_progress',
          folderPath: '',
          tags: [],
          source
        });
      }
      await refresh();
      message.success('已收录可验证的会话产物');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '收录失败，请重试');
      await refresh();
    } finally {
      setCollecting(false);
    }
  }
  return (
    <div className="persistent-resource-workspace">
      {reconcile.isError && (
        <Alert
          type="warning"
          showIcon
          message="部分历史成果尚未同步"
          description={interfaceCopy('已有成果仍可查看，可以重试同步历史交付。')}
          action={
            <Button onClick={() => reconcileRuns({ collaborationId: cid, runIds: sourceRuns })}>
              {interfaceCopy('重试同步')}
            </Button>
          }
        />
      )}
      {query.isError && (
        <Alert
          type="error"
          showIcon
          message="资源加载失败"
          description={query.error.message}
          action={<Button onClick={() => void query.refetch()}>{interfaceCopy('重试')}</Button>}
        />
      )}
      {query.isPending ? (
        <div className="resource-loading">
          <ContentState busy title="加载资源…" />
        </div>
      ) : kind === 'artifact' ? (
        <CollaborationArtifactWorkspace
          {...props}
          items={resources.map(resourceReference)}
          artifactCollection={artifacts}
          onCreate={() => setEditor('new')}
          onManage={(item) => manage(item.id)}
        />
      ) : (
        <CollaborationMaterialWorkspace
          items={resources.map((r) => ({
            ...resourceReference(r),
            updatedByName: names[r.updatedBy] ?? '会话成员'
          }))}
          onOpen={props.onPreview}
          onCompose={() => setEditor('new')}
          allowExternal={false}
          onSearch={setSearch}
          onManage={(item) => manage(item.id)}
        />
      )}
      {query.hasNextPage && (
        <div className="resource-load-more">
          <Button loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
            {interfaceCopy('加载更多（已加载 ')}
            {resources.length} {interfaceCopy(' 份）')}
          </Button>
        </div>
      )}
      {editor && (
        <ResourceEditor
          key={editor === 'new' ? 'new' : editor.id}
          resource={editor === 'new' ? undefined : editor}
          cid={cid}
          kind={kind}
          matters={props.matters}
          onCollect={editor === 'new' && props.items.length > 0 ? collectExisting : undefined}
          collecting={collecting}
          onClose={() => setEditor(undefined)}
          onSaved={async () => {
            await refresh();
            setEditor(undefined);
          }}
        />
      )}
    </div>
  );
}

function ResourceEditor({
  resource,
  cid,
  kind,
  matters,
  onCollect,
  collecting,
  onClose,
  onSaved
}: {
  resource?: CollaborationResource;
  cid: string;
  kind: ResourceKind;
  matters?: Props['matters'];
  onCollect?: () => Promise<void>;
  collecting?: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [source, setSource] = useState<ResourceSource | undefined>(resource?.source);
  const [uploading, setUploading] = useState(false);
  const request = useRef<{ signature: string; id: string } | undefined>(undefined);
  const history = useQuery({
    queryKey: ['resource-history', cid, resource?.id, resource?.revision],
    queryFn: () => collaborationResourcesApi.history(cid, resource!.id),
    enabled: Boolean(resource)
  });
  const save = useMutation({
    mutationFn: collaborationResourcesApi.save,
    onSuccess: onSaved,
    onError: (e) => message.error(e.message)
  });
  async function upload(file: File) {
    setUploading(true);
    try {
      const attachment = await uploadAgentAttachment(file);
      setSource({
        kind: 'attachment',
        id: attachment.id,
        version: 1,
        digest: attachment.contentDigest,
        name: attachment.name,
        mediaType: attachment.mediaType,
        sizeBytes: attachment.sizeBytes
      });
      form.setFieldsValue({
        title: attachment.name,
        type: classifyArtifactType({
          id: attachment.id,
          kind: 'upload',
          title: attachment.name,
          mediaType: attachment.mediaType
        })
      });
    } catch (e) {
      message.error(e instanceof Error ? e.message : '上传失败');
    } finally {
      setUploading(false);
    }
  }
  async function submit(targetKind = kind) {
    const values = await form.validateFields().catch(() => undefined);
    if (!values) return;
    if (!source) {
      message.warning('请先上传文件');
      return;
    }
    const payload = {
      ...values,
      matterId: values.matterId ?? '',
      collaborationId: cid,
      source,
      kind: targetKind,
      expectedRevision: targetKind === kind ? (resource?.revision ?? 0) : 0,
      derivedFromId: targetKind === kind ? (resource?.derivedFromId ?? '') : (resource?.id ?? '')
    };
    const signature = JSON.stringify(payload);
    if (request.current?.signature !== signature)
      request.current = { signature, id: createClientIdempotencyKey('resource-save') };
    save.mutate({ ...payload, requestId: request.current.id } as SaveResourceRequest);
  }
  return (
    <Modal
      open
      title={
        resource
          ? interfaceCopy('管理资源')
          : kind === 'artifact'
            ? interfaceCopy('上传成果')
            : interfaceCopy('上传资料')
      }
      overlaySize="standard"
      onCancel={onClose}
      destroyOnHidden
      footer={
        <Space>
          {onCollect && (
            <Button variant="outlined" loading={collecting} onClick={() => void onCollect()}>
              {interfaceCopy('收录已有文件')}
            </Button>
          )}
          {resource?.kind === 'artifact' && (
            <Button
              variant="outlined"
              disabled={save.isPending}
              onClick={() => void submit('material')}
            >
              {interfaceCopy('复用为资料')}
            </Button>
          )}
          <Button onClick={onClose}>{interfaceCopy('取消')}</Button>
          <SaveButton
            variant="solid"
            loading={save.isPending || uploading}
            onClick={() => void submit()}
          >
            {interfaceCopy('保存')}
          </SaveButton>
        </Space>
      }
    >
      {!resource && (
        <div className="resource-file-input">
          <FilePicker
            aria-label={interfaceCopy('选择文件')}

            disabled={uploading || save.isPending}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
            }}
          />
        </div>
      )}
      {source && (
        <p className="resource-source-caption">
          {source.name} · v{source.version}
        </p>
      )}
      <Form
        form={form}
        layout="vertical"
        initialValues={
          resource ?? {
            title: '',
            summary: '',
            type: 'document',
            status: kind === 'material' ? 'completed' : 'in_progress',
            folderPath: '',
            tags: []
          }
        }
      >
        <Form.Item
          name="title"
          label={interfaceCopy('名称')}
          rules={[{ required: true, whitespace: true, max: 255 }]}
        >
          <Input maxLength={255} />
        </Form.Item>
        <div className="resource-form-pair">
          <Form.Item name="type" label={interfaceCopy('类型')}>
            <Select
              options={artifactTypeFilters
                .filter((f) => f.value !== 'all')
                .map((f) => ({ value: f.value, label: f.label }))}
            />
          </Form.Item>
          <Form.Item name="status" label={interfaceCopy('状态')}>
            <Select
              options={Object.entries(artifactStatusLabels).map(([value, label]) => ({
                value,
                label
              }))}
            />
          </Form.Item>
        </div>
        <Form.Item name="summary" label={interfaceCopy('简介')}>
          <Input.TextArea maxLength={4000} rows={3} />
        </Form.Item>
        <div className="resource-form-pair">
          <Form.Item name="folderPath" label={interfaceCopy('文件夹')}>
            <Input maxLength={255} placeholder={interfaceCopy('例如：研究资料 / 竞品分析')} />
          </Form.Item>
          <Form.Item name="tags" label={interfaceCopy('标签')}>
            <Select mode="tags" maxCount={16} />
          </Form.Item>
        </div>
        <Form.Item name="matterId" label={interfaceCopy('关联事项')}>
          <Select
            allowClear
            options={(matters ?? []).map(({ matter }) => ({
              value: matter.matterId,
              label: matter.title
            }))}
          />
        </Form.Item>
      </Form>
      {resource && (
        <div className="resource-revision-history">
          <strong>{interfaceCopy('修订记录')}</strong>
          {history.isError ? (
            <StatusNotice as="p" tone="error" role="alert">
              {interfaceCopy('历史加载失败')}
            </StatusNotice>
          ) : (
            history.data?.data.map((r) => (
              <p key={r.revision}>
                {interfaceCopy('第 ')}
                {r.revision}
                {interfaceCopy(' 次修订 · ')}
                {artifactStatusLabels[r.status]} ·{' '}
                {new Date(r.updatedAt).toLocaleString(interfaceLocale())}
                {interfaceCopy(' · 文件 v')}
                {r.source.version}
              </p>
            ))
          )}
        </div>
      )}
    </Modal>
  );
}
