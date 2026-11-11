import { agendaProviderLabels, type AgendaProvider } from '@keeco/contracts';
import { BrandLogoAvatar } from '@keeco/components/basic/BrandLogoAvatar';
import { resolveCommunicationLogo } from '@keeco/shared/brandLogos';

export function AgendaProviderLabel({ providers }: { providers: AgendaProvider[] }) {
  const unique = [...new Set(providers)];
  return (
    <span className="meeting-agenda-provider">
      {unique.map((provider) => (
        <BrandLogoAvatar
          key={provider}
          logo={resolveCommunicationLogo(provider)}
          label={agendaProviderLabels[provider]}
          className="meeting-agenda-provider-logo"
        />
      ))}
      <span>{unique.map((provider) => agendaProviderLabels[provider]).join(' · ') || '日程'}</span>
    </span>
  );
}
