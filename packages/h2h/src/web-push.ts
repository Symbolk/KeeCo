import type { Pool } from 'pg';
import { companionSettingsSchema } from '@keeco/contracts';
import {
  createWebPushTransport,
  NotificationWebPush,
  type WebPushConfiguration
} from '@keeco/notification-service';
import { companionNotificationAllowed } from './settings.js';
import type { CompanionActor } from '@keeco/session';

export async function createCompanionWebPush(options: {
  pool: Pool;
  config: WebPushConfiguration;
  cipher: ConstructorParameters<typeof NotificationWebPush>[0]['cipher'];
  readable(actor: CompanionActor, sessionId: string): Promise<unknown>;
}) {
  const transport = await createWebPushTransport(options.config, options.cipher);
  return new NotificationWebPush({
    ...options,
    transport,
    eligible: async (accountId, notification) => {
      const match =
        /^\/session\/([a-f0-9-]{36})\?(?:panel=goals|highlightItem=question%3A[a-f0-9-]{36})$/.exec(
          notification.route
        );
      if (!match) return false;
      const row = (
        await options.pool.query(
          `SELECT c.settings FROM companion_settings c JOIN session_aliases a
      ON a.source_kind='personal-companion' AND a.source_id=c.account_id
      WHERE c.account_id=$1 AND a.session_id=$2 AND a.tenant_id=$3`,
          [accountId, match[1], notification.tenantId]
        )
      ).rows[0];
      if (!row) return false;
      const settings = companionSettingsSchema.parse(
        typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings
      );
      return (
        companionNotificationAllowed(settings, 'system', new Date()) &&
        Boolean(
          await options.readable(
            { tenantId: notification.tenantId, userId: notification.userId },
            match[1]!
          )
        )
      );
    }
  });
}
