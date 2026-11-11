import type { ConnectionInteractionResponse, ConnectionInteractionView } from '@keeco/contracts';

export interface SessionConnectionRequiredCardProps {
  request: ConnectionInteractionView;
  selectedConnectionId?: string;
  selectedConnected?: boolean;
  onSelect: (connectionId: string, connected?: boolean) => void;
  onRespond: (response: ConnectionInteractionResponse) => void | Promise<void>;
  busy?: boolean;
  error?: string;
}
