// ---- Employee notifications ----

export type AppNotificationLevel = 'info' | 'success' | 'warning' | 'error';

export interface AppNotificationView {
  id: string;
  tenantId: string;
  userId: string;
  title: string;
  body: string;
  level: AppNotificationLevel;
  actionLabel: string;
  actionRoute: string;
  readAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AppNotificationsResponse {
  data: AppNotificationView[];
  unreadCount: number;
}

/** Minimal state receipt; notification content requires the list/read permission. */
export type AppNotificationReadReceipt = Pick<AppNotificationView, 'id' | 'updatedAt'> & {
  readAt: string | null;
};
