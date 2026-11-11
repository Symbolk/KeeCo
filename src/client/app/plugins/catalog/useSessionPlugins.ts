import { createElement, useState, type Dispatch, type SetStateAction } from 'react';
import { useQuery } from '@tanstack/react-query';
import { sessionPluginSelectionKey, type SessionPluginSelection } from '@keeco/contracts';
import { apiGet } from '../../../shared/api/client';
import type { ExecutionPluginCatalogItemView } from '../../../shared/api/types';
import { useAuth } from '../../../shared/auth';
import { queryKeys } from '../../../shared/hooks/queryKeys';
import { SessionPluginComposer } from './SessionPluginComposer';

/** The shared session projection of the application Cordis catalog. */
export function useSessionPlugins(
  selected: SessionPluginSelection[],
  setSelected: Dispatch<SetStateAction<SessionPluginSelection[]>>,
  disabledReason?: string
) {
  const { user, status } = useAuth();
  const [opened, setOpened] = useState(false);
  const [editing, setEditing] = useState(false);
  const catalog = useQuery({
    queryKey: [...queryKeys.sessionPluginCatalog.current, user?.tenantId, user?.id],
    enabled: status === 'authenticated' && (opened || selected.length > 0),
    queryFn: () => apiGet<{ items: ExecutionPluginCatalogItemView[] }>('/api/v1/session-plugins')
  });
  const choices = (catalog.data?.items ?? []).map((item) => ({
    ...item,
    selection:
      item.selection ??
      (item.installationHandle && item.installationControlVersion
        ? {
            installationId: item.installationHandle,
            controlVersion: item.installationControlVersion,
            operations: item.abilities.map((ability) => ability.id)
          }
        : undefined)
  }));
  const find = (selection: SessionPluginSelection) =>
    choices.find(
      (item) =>
        item.selection &&
        sessionPluginSelectionKey(item.selection) === sessionPluginSelectionKey(selection)
    );
  const drift =
    Boolean(catalog.data) &&
    !catalog.error &&
    selected.some((selection) => {
      const item = find(selection);
      return (
        !item?.selectable ||
        !item.selection ||
        selection.operations.some((op) => !item.selection!.operations.includes(op))
      );
    });
  const current = selected.map((selection) => ({
    ...(find(selection)?.selection ?? selection),
    operations: selection.operations,
    ...('cordis' in selection && selection.config !== undefined ? { config: selection.config } : {})
  }));

  return {
    current,
    drift,
    catalog,
    control: {
      count: selected.length,
      detail: '编辑会话插件组合',
      disabled: status !== 'authenticated' || Boolean(disabledReason),
      onOpen: () => {
        setOpened(true);
        setEditing(true);
      },
      panel: createElement(SessionPluginComposer, {
        open: editing,
        onClose: () => setEditing(false),
        items: choices,
        selected: current,
        onChange: setSelected,
        loading: catalog.isLoading,
        error: catalog.error ? '插件目录读取失败，请重试' : undefined,
        onReload: () => void catalog.refetch()
      })
    }
  };
}
