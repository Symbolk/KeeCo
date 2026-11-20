import type { Plugin } from '@keeco/cordis';
import type { ResourceEvaluator } from '@keeco/identity';
import type { NotificationService } from '@keeco/notifications';
export * from './tools.js';
declare module '@keeco/cordis' {
  interface Context {
    notifications: NotificationService;
  }
}
export function createNotificationsPlugin(
  service: NotificationService,
  evaluator?: ResourceEvaluator,
  ownership: 'plugin' | 'host' = 'plugin'
): Plugin.Object {
  return {
    name: 'keeco-notifications',
    provide: ['notifications'],
    inject: evaluator ? ['authorization'] : [],
    apply(ctx) {
      if (evaluator) ctx.effect(() => ctx.authorization.evaluator('notifications', evaluator));
      if (ownership === 'plugin') ctx.effect(() => () => service.dispose());
      ctx.provide('notifications', service);
    }
  };
}
