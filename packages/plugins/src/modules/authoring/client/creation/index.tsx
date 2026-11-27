import type { Plugin } from '@keeco/cordis';
import type { ComposerActionsOwner } from '@keeco/client-ui';
import { keecoCreationPlugin } from '@keeco/contracts';
import { useSessionContribution } from '@keeco/shared/pluginUI/sessionExtensions';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useAuth } from '@keeco/shared/auth';
import { IconButton, StatusNotice } from '@keeco/components/basic';
import { Sparkles } from 'lucide-react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { lazy, Suspense, useMemo, useState } from 'react';
import { useCreationCandidate } from './api';
import type { CatalogDetailProvider } from '@keeco/shared/pluginUI/catalogDetail';

const CreationSession = lazy(() => import('./KeeCoCreation'));
const parameter = 'keecoCreation';

export const creationCatalogDetail: CatalogDetailProvider = ({ pkg }) =>
  pkg.packageKey === keecoCreationPlugin.packageName && pkg.platformState === 'active'
    ? { hideActiveBadges: true }
    : undefined;

function CreationComposerAction({ actions, disabled }: ComposerActionsOwner) {
  const action = actions.find(({ id }) => id === keecoCreationPlugin.uiKey);
  return action ? (
    <IconButton
      type="text"
      label={action.label}
      title={action.disabledReason || action.label}
      disabled={disabled || !!action.disabledReason}
      icon={<Sparkles size={18} />}
      onClick={action.onExecute}
    />
  ) : null;
}

function CreationSessionExtension({ sessionId }: { sessionId?: string }) {
  const { user } = useAuth();
  const language = useInterfaceLanguage();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const label = language.startsWith('zh') ? 'KeeCo 创作' : 'KeeCo-Creation';
  const choice = params.get(parameter);
  const open = choice === '1';
  const [mountedAt] = useState(() => new Date().toISOString());
  const available =
    user?.kind === 'local-owner' && !user.unavailableFeatures?.includes('sessionAuthoring');
  const { saved } = useCreationCandidate(sessionId, available);
  const candidate = saved.data?.candidate;
  const contribution = useMemo(() => {
    if (!available) return { key: keecoCreationPlugin.uiKey };
    const change = (visible: boolean) => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.set(parameter, visible ? '1' : '0');
          return next;
        },
        { replace: true, state: location.state }
      );
    };
    return {
      key: keecoCreationPlugin.uiKey,
      composer: {
        key: keecoCreationPlugin.uiKey,
        action: {
          label,
          icon: Sparkles,
          newSession: { title: label, query: { [parameter]: '1' } },
          onOpen: () => change(true)
        }
      },
      timelineEntries:
        sessionId && (choice !== null || candidate)
          ? [
              {
                key: 'creation',
                at: candidate?.createdAt ?? mountedAt,
                node: (
                  <Suspense
                    fallback={
                      <StatusNotice tone="loading" role="status">
                        {interfaceCopy('加载中…', {}, language)}
                      </StatusNotice>
                    }
                  >
                    <CreationSession
                      sessionId={sessionId}
                      label={label}
                      open={open}
                      onOpenChange={change}
                    />
                  </Suspense>
                )
              }
            ]
          : []
    };
  }, [
    available,
    candidate,
    choice,
    label,
    language,
    mountedAt,
    open,
    sessionId,
    setParams,
    location.state
  ]);
  useSessionContribution(contribution);
  return null;
}

export function createKeeCoCreationUIPlugin(): Plugin.Object {
  return {
    name: 'keeco-creation-ui',
    inject: ['slots'],
    apply(ctx) {
      ctx.slots.register(
        { name: 'session.extensions', id: keecoCreationPlugin.uiKey },
        async () => CreationSessionExtension
      );
      ctx.slots.register(
        { name: 'composer.actions', id: keecoCreationPlugin.uiKey },
        async () => CreationComposerAction
      );
    }
  };
}
