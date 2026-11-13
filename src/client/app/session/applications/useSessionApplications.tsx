import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction
} from 'react';
import { useQuery } from '@tanstack/react-query';
import type {
  AppInstallation,
  AppInstallationDetail,
  AppSessionSelection,
  ResolvedAppCapability
} from '@keeco/contracts';
import {
  Alert,
  Button,
  Checkbox,
  ContentState,
  Drawer,
  SearchInput
} from '@keeco/components/basic';
import { useAuth } from '@keeco/shared/auth';
import { applicationsApi } from '@keeco/shared/api/applications';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import {
  applicationError,
  hostNames,
  installationLabel
} from '../../pages/applications/presentation';
import './sessionApplications.css';

export interface SessionApplicationChoice {
  installation: AppInstallation;
  detail?: AppInstallationDetail;
  capabilities: ResolvedAppCapability[];
  error?: string;
  selectionError?: string;
  refreshedSelection?: { previous: AppSessionSelection; current: AppSessionSelection };
}
export function selectableApplicationCapabilities(row: SessionApplicationChoice) {
  const installation = row.installation;
  if (
    row.error ||
    !row.detail ||
    row.detail.version.revokedAt ||
    installation.desiredState !== 'enabled' ||
    installation.observedState !== 'ready' ||
    !installation.effective
  )
    return [];
  return row.capabilities.filter(
    (capability) =>
      capability.installationId === installation.id &&
      capability.versionId === installation.effective!.versionId &&
      capability.installationRevisionId === installation.effective!.revisionId &&
      capability.controlRevision === installation.controlRevision &&
      (capability.kind === 'instruction' ||
        ((capability.kind === 'action' || capability.kind === 'resource') &&
          Boolean(capability.inputSchema))) &&
      ['available', 'authorization-required'].includes(capability.availability.state)
  );
}
export function applicationSelectionProblem(
  selected: readonly AppSessionSelection[],
  rows: readonly SessionApplicationChoice[]
) {
  return selected.some((selection) => {
    const row = rows.find((item) => item.installation.id === selection.installationId);
    return (
      !row ||
      row.installation.effective?.revisionId !== selection.revisionId ||
      selection.capabilityIds.some(
        (id) => !selectableApplicationCapabilities(row).some((capability) => capability.id === id)
      )
    );
  });
}
function refreshDraft(
  selected: readonly AppSessionSelection[],
  rows: readonly SessionApplicationChoice[]
) {
  return selected.map((selection) => {
    const refreshed = rows.find(
      (row) => row.installation.id === selection.installationId
    )?.refreshedSelection;
    return refreshed && JSON.stringify(refreshed.previous) === JSON.stringify(selection)
      ? refreshed.current
      : selection;
  });
}
function selectionProblemReason(
  selected: readonly AppSessionSelection[],
  rows: readonly SessionApplicationChoice[]
) {
  for (const selection of selected) {
    const row = rows.find((item) => item.installation.id === selection.installationId);
    if (!row) return copy('所选应用已卸载或无法访问，请检查应用设置。');
    if (!applicationSelectionProblem([selection], [row])) continue;
    return (
      row.error ||
      row.selectionError ||
      row.installation.failure?.message ||
      (row.installation.desiredState === 'disabled'
        ? copy('所选应用已停用，请在应用设置中启用。')
        : row.installation.observedState === 'pending'
          ? copy('所选应用正在准备，稍后会自动恢复。')
          : copy('所选功能暂不可用，请检查应用连接或调整功能选择。'))
    );
  }
}
async function loadChoices(
  signal: AbortSignal,
  selected: readonly AppSessionSelection[]
): Promise<SessionApplicationChoice[]> {
  const installations = await applicationsApi.installations(signal);
  return Promise.all(
    installations
      .filter((row) => !['uninstalled', 'uninstalling'].includes(row.desiredState))
      .map(async (installation) => {
        try {
          const detail = await applicationsApi.installationDetail(installation.id, signal);
          const current = detail.installation;
          const capabilities =
            current.desiredState === 'enabled' &&
            current.observedState === 'ready' &&
            !detail.version.revokedAt
              ? await applicationsApi.capabilities(current.id, signal, 'session')
              : [];
          const row: SessionApplicationChoice = { installation: current, detail, capabilities };
          const selection = selected.find((entry) => entry.installationId === current.id);
          if (
            selection &&
            current.effective &&
            current.effective.revisionId !== selection.revisionId &&
            selectableApplicationCapabilities(row).length
          ) {
            try {
              row.refreshedSelection = {
                previous: selection,
                current: await applicationsApi.refreshSessionSelection(selection, signal)
              };
            } catch (error) {
              row.selectionError = applicationError(error);
            }
          }
          return row;
        } catch (error) {
          return { installation, capabilities: [], error: applicationError(error) };
        }
      })
  );
}
/** Unsent drafts follow the same installed capabilities; submitted tasks retain exact pins. */
export function useSessionApplications(
  draft: AppSessionSelection[],
  setSelected: Dispatch<SetStateAction<AppSessionSelection[]>>,
  disabledReason?: string
) {
  const { user, status } = useAuth();
  const owner =
    user?.kind === 'local-owner'
      ? user.ownerId && `local-owner:${user.ownerId}`
      : user?.accountId && `account:${user.accountId}`;
  const authenticated = status === 'authenticated' && Boolean(owner);
  const [open, setOpen] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [query, setQuery] = useState('');
  const [requestedInstallation, setRequestedInstallation] = useState<string | null>(null);
  const openFor = useCallback((installationId: string) => {
    setRequestedInstallation(installationId);
    setQuery('');
    setOpen(true);
  }, []);
  const latest = useRef(draft);
  const mentionNames = useRef(new Map<string, string>());
  latest.current = draft;
  const catalog = useQuery({
    queryKey: ['applications', owner, 'session-selection'],
    enabled: authenticated && (open || browsing || draft.length > 0),
    queryFn: ({ signal }) => loadChoices(signal, latest.current),
    refetchInterval: draft.length ? 15000 : false
  });
  const rows = catalog.data ?? [];
  const selected = refreshDraft(draft, rows);
  useEffect(() => {
    if (!catalog.data) return;
    setSelected((values) => {
      const refreshed = refreshDraft(values, catalog.data);
      return JSON.stringify(values) === JSON.stringify(refreshed) ? values : refreshed;
    });
  }, [catalog.data, setSelected]);
  const reason = !selected.length
    ? undefined
    : disabledReason ||
      (!authenticated
        ? copy('请登录后检查所选应用。')
        : catalog.isPending
          ? copy('正在检查所选应用。')
          : catalog.isError
            ? copy('无法检查所选应用，请重试。')
            : selectionProblemReason(selected, rows));
  const remove = (installationId: string) =>
    setSelected((values) => values.filter((row) => row.installationId !== installationId));
  const toggle = (
    row: SessionApplicationChoice,
    capability: ResolvedAppCapability,
    checked: boolean
  ) => {
    if (
      disabledReason ||
      !selectableApplicationCapabilities(row).some((item) => item.id === capability.id)
    )
      return;
    setSelected((values) => {
      const previous = values.find((item) => item.installationId === row.installation.id);
      const ids =
        previous?.revisionId === capability.installationRevisionId ? previous.capabilityIds : [];
      const next = checked
        ? [...new Set([...ids, capability.id])]
        : ids.filter((id) => id !== capability.id);
      if (next.length > 128 || (!previous && values.length >= 32)) return values;
      const others = values.filter((item) => item.installationId !== row.installation.id);
      return next.length
        ? [
            ...others,
            {
              installationId: row.installation.id,
              revisionId: capability.installationRevisionId,
              capabilityIds: next
            }
          ]
        : others;
    });
  };
  const openPicker = () => {
    setRequestedInstallation(null);
    setOpen(true);
  };
  const add = (row: SessionApplicationChoice, capabilities: ResolvedAppCapability[]) => {
    if (disabledReason || !authenticated || !capabilities.length) return;
    setSelected((values) => {
      const previous = values.find((item) => item.installationId === row.installation.id);
      const revisionId = row.installation.effective?.revisionId;
      if (!revisionId) return values;
      const previousIds =
        previous && !applicationSelectionProblem([previous], [row]) ? previous.capabilityIds : [];
      const capabilityIds = [...new Set([...previousIds, ...capabilities.map((item) => item.id)])];
      if (capabilityIds.length > 128 || (!previous && values.length >= 32)) return values;
      return [
        ...values.filter((item) => item.installationId !== row.installation.id),
        { installationId: row.installation.id, revisionId, capabilityIds }
      ];
    });
  };
  const paletteRows = rows.map((row) => {
    const pin = selected.find((item) => item.installationId === row.installation.id);
    const available = selectableApplicationCapabilities(row);
    const name = row.detail?.version.definition.meta.name ?? copy('应用信息暂不可用');
    const duplicate = rows.some(
      (other) =>
        other.installation.id !== row.installation.id &&
        other.detail?.version.definition.meta.name === name
    );
    const instance = duplicate
      ? `${copy(hostNames[row.installation.target.host])} · ${new Date(row.installation.createdAt).toLocaleString()}`
      : '';
    if (row.detail)
      mentionNames.current.set(
        `${owner}:${row.installation.id}`,
        instance ? `${name} (${instance})` : name
      );
    const disabled = Boolean(
      disabledReason ||
      !authenticated ||
      catalog.isError ||
      !available.length ||
      (!pin && selected.length >= 32)
    );
    const unavailable =
      disabledReason ||
      row.error ||
      (pin && applicationSelectionProblem([pin], [row])
        ? selectionProblemReason([pin], [row])
        : !available.length
          ? (row.installation.failure?.message ??
            row.capabilities.flatMap((capability) =>
              capability.availability.state === 'available' ? [] : [capability.availability.reason]
            )[0] ??
            copy('此应用暂未提供可在会话中使用的功能。'))
          : undefined);
    return {
      row,
      pin,
      available,
      name,
      instance,
      mentionName: instance ? `${name} (${instance})` : name,
      disabled,
      unavailable
    };
  });
  const selectedSummary = reason ? (
    <div className="session-applications-status" role="status">
      {reason}
      <Button onClick={() => void catalog.refetch()}>{copy('重试')}</Button>
      <Button onClick={openPicker}>{copy('管理应用')}</Button>
    </div>
  ) : null;
  const needle = query.trim().toLocaleLowerCase();
  const visible = rows.filter(
    (row) =>
      (!requestedInstallation || row.installation.id === requestedInstallation) &&
      (!needle ||
        [
          row.detail?.version.definition.meta.name,
          row.detail?.version.definition.meta.summary,
          ...row.capabilities.map((cap) => cap.title)
        ]
          .join(' ')
          .toLocaleLowerCase()
          .includes(needle))
  );
  return {
    current: selected,
    openFor,
    drift: Boolean(reason),
    reason,
    catalog,
    async validate() {
      if (!latest.current.length) return [];
      if (!authenticated || disabledReason)
        throw new Error(reason ?? disabledReason ?? copy('请登录后检查应用。'));
      const snapshot = latest.current;
      const result = await catalog.refetch();
      if (result.error || !result.data) throw new Error(copy('无法检查所选应用，请重试。'));
      const refreshed = refreshDraft(snapshot, result.data);
      if (
        JSON.stringify(latest.current) !== JSON.stringify(snapshot) &&
        JSON.stringify(latest.current) !== JSON.stringify(refreshed)
      )
        throw new Error(copy('应用选择已更改，请再次发送。'));
      const problem = selectionProblemReason(refreshed, result.data);
      if (problem) throw new Error(problem);
      latest.current = refreshed;
      setSelected(refreshed);
      return refreshed;
    },
    control: {
      label: copy('应用'),
      count: selected.length,
      detail: copy('选择本轮可使用的应用功能'),
      disabled: !authenticated,
      onOpen: openPicker,
      summary: selectedSummary,
      mentions: selected.flatMap((selection) => {
        const name = mentionNames.current.get(`${owner}:${selection.installationId}`);
        return name
          ? [
              {
                id: selection.installationId,
                name,
                onRemove: () => remove(selection.installationId)
              }
            ]
          : [];
      }),
      palette: {
        loading: authenticated && catalog.isPending,
        error: !authenticated
          ? copy('请登录后选择应用。')
          : catalog.isError
            ? copy('应用列表读取失败，请重试。')
            : undefined,
        onBrowse: setBrowsing,
        onRetry: () => {
          void catalog.refetch();
        },
        applications: paletteRows.map(
          ({ row, pin, available, name, instance, mentionName, disabled, unavailable }) => ({
            id: row.installation.id,
            name,
            mentionName,
            description: [instance, unavailable ?? row.detail?.version.definition.meta.summary]
              .filter(Boolean)
              .join(' · '),
            searchText: row.detail?.version.definition.key ?? '',
            selected: Boolean(
              pin && available.every((capability) => pin.capabilityIds.includes(capability.id))
            ),
            disabled: disabled || available.length > 128,
            onSelect: () => add(row, available)
          })
        ),
        operations: paletteRows.flatMap(
          ({ row, pin, available, name, instance, mentionName, disabled }) =>
            available.map((capability) => ({
              id: capability.id,
              name: `${name} · ${capability.title}`,
              mentionName,
              description: [instance, capability.description].filter(Boolean).join(' · '),
              searchText: `${row.detail?.version.definition.key} ${capability.key}`,
              selected: Boolean(pin?.capabilityIds.includes(capability.id)),
              disabled:
                disabled ||
                Boolean(
                  pin &&
                  pin.capabilityIds.length >= 128 &&
                  !pin.capabilityIds.includes(capability.id)
                ),
              onSelect: () => add(row, [capability])
            }))
        )
      },
      panel: (
        <Drawer
          title={copy('本轮应用')}
          open={open}
          onClose={() => setOpen(false)}
          overlaySize="standard"
          destroyOnHidden
          footer={
            <Button type="primary" onClick={() => setOpen(false)}>
              {copy('完成')}
            </Button>
          }
        >
          <div className="session-applications-picker">
            <p>
              {copy('选择下一轮任务可使用的功能。实际调用仍会检查权限，进行中的任务保留原选择。')}
            </p>
            {disabledReason && <Alert type="info" title={disabledReason} />}
            {reason && <Alert type="warning" title={reason} />}
            {requestedInstallation && (
              <Button onClick={() => setRequestedInstallation(null)}>{copy('显示所有应用')}</Button>
            )}
            <SearchInput aria-label={copy('搜索已安装应用')} value={query} onChange={setQuery} />
            {catalog.isPending ? (
              <ContentState title={copy('读取已安装应用')} busy />
            ) : catalog.isError ? (
              <ContentState
                tone="error"
                title={copy('应用列表读取失败')}
                actions={<Button onClick={() => void catalog.refetch()}>{copy('重试')}</Button>}
              />
            ) : null}
            {selected
              .filter(
                (selection) => !rows.some((row) => row.installation.id === selection.installationId)
              )
              .map((selection, index) => (
                <div key={selection.installationId} className="session-applications-heading">
                  <span>
                    {copy('不可用的应用')} {index + 1}
                  </span>
                  <Button onClick={() => remove(selection.installationId)}>{copy('移除')}</Button>
                </div>
              ))}
            <ul className="session-applications-list">
              {visible.map((row) => {
                const pin = selected.find((item) => item.installationId === row.installation.id);
                const stale = Boolean(pin && applicationSelectionProblem([pin], [row]));
                const available = selectableApplicationCapabilities(row);
                return (
                  <li key={row.installation.id}>
                    <div className="session-applications-heading">
                      <h3>
                        {row.detail?.version.definition.meta.name ?? copy('应用信息暂不可用')}
                      </h3>
                      <span>{copy(installationLabel(row.installation))}</span>
                    </div>
                    <p>
                      {copy(hostNames[row.installation.target.host])} ·{' '}
                      {new Date(row.installation.createdAt).toLocaleString()}
                    </p>
                    {row.error && <p role="alert">{row.error}</p>}
                    {stale && <p role="alert">{selectionProblemReason([pin!], [row])}</p>}
                    {row.capabilities.map((capability) => (
                      <div className="session-applications-capability" key={capability.id}>
                        <Checkbox
                          checked={Boolean(
                            pin?.revisionId === capability.installationRevisionId &&
                            pin.capabilityIds.includes(capability.id)
                          )}
                          disabled={
                            Boolean(disabledReason) ||
                            !available.some((item) => item.id === capability.id) ||
                            (!pin && selected.length >= 32)
                          }
                          onChange={(event) => toggle(row, capability, event.target.checked)}
                        >
                          {capability.title}
                        </Checkbox>
                        <p>{capability.description}</p>
                        {capability.availability.state !== 'available' && (
                          <p>{capability.availability.reason}</p>
                        )}
                      </div>
                    ))}
                    {!row.capabilities.length && (
                      <p>{row.installation.failure?.message ?? copy('此安装暂未提供可用功能。')}</p>
                    )}
                    <div className="session-applications-actions">
                      {pin && (
                        <Button onClick={() => remove(row.installation.id)}>
                          {copy('移除选择')}
                        </Button>
                      )}
                      <a
                        href={`/market?app=${row.installation.appId}&installation=${row.installation.id}&tab=installation`}
                      >
                        {copy('管理应用')}
                      </a>
                    </div>
                  </li>
                );
              })}
            </ul>
            {!catalog.isPending && !catalog.isError && !visible.length && (
              <ContentState
                title={copy(
                  requestedInstallation
                    ? '此安装已不可用，请返回应用商店检查。'
                    : needle
                      ? '没有找到匹配的应用'
                      : '尚无已安装应用'
                )}
              />
            )}
            <div className="session-applications-actions">
              <Button onClick={() => void catalog.refetch()}>{copy('刷新状态')}</Button>
              <a href="/market">{copy('浏览应用商店')}</a>
            </div>
          </div>
        </Drawer>
      )
    }
  };
}
