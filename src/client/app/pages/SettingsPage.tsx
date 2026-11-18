import { Navigate, useLocation } from 'react-router-dom';
import { UserTaskDefaultsSettingsPage } from '../shells/UserTaskDefaultsSettings';

export default function SettingsPage() {
  const location = useLocation();
  const migratedHref = migratedSettingsHref(location.search, location.hash);
  if (migratedHref) return <Navigate to={migratedHref} state={location.state} replace />;
  const requested =
    location.hash === '#settings-about'
      ? 'about'
      : new URLSearchParams(location.search).get('section') || 'general';
  const section = [
    'general',
    'appearance',
    'preferences',
    'voice',
    'performance',
    'about',
    'documents',
    'collaboration',
    'decisions'
  ].includes(requested)
    ? requested
    : 'general';
  return (
    <UserTaskDefaultsSettingsPage
      section={
        ['documents', 'collaboration', 'decisions'].includes(section) ? 'preferences' : section
      }
    />
  );
}

export function migratedSettingsHref(search: string, hash = ''): string | undefined {
  const params = new URLSearchParams(search);
  const requested = params.get('section');
  switch (requested) {
    case 'advanced':
      return '/settings?section=preferences';
    case 'authorizations':
      return '/settings/capabilities/plugins';
    case 'external-agents':
      return '/market/agents?tab=local';
    case 'models':
      return '/settings/models';
    case 'plugins':
      return '/market/plugins';
    case 'skills':
      return '/market/skills';
    case 'agents':
      return '/market/agents';
    case 'workflows':
      return '/market/workflows';
    case 'knowledge':
      return '/knowledge';
    case 'account':
      return '/profile';
    case 'model-access':
      return '/settings/models';
    case 'api-keys':
      return '/profile/api-keys';
    case 'notifications':
      return '/notifications';
    case 'memory':
      return '/memory';
    default: {
      const anchors: Record<string, string> = {
        '#settings-appearance': 'appearance',
        '#settings-home-layout': 'appearance',
        '#settings-task-preferences': 'preferences',
        '#settings-document-operations': 'preferences',
        '#settings-decisions': 'preferences',
        '#settings-voice': 'voice',
        '#settings-performance': 'performance'
      };
      const section = anchors[hash];
      if (!section || (requested && requested !== 'general')) return undefined;
      params.set('section', section);
      return `/settings?${params}${hash}`;
    }
  }
}
