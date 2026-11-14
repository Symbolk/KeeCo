import type { Plugin } from '@keeco/cordis';
import type { ResourceEvaluator } from '@keeco/identity';
import type { PersonalContacts } from './personal.js';

declare module '@keeco/cordis' {
  interface Context {
    personalContacts: PersonalContacts;
  }
}

export function createPersonalContactsPlugin(
  service: PersonalContacts,
  evaluator: ResourceEvaluator,
  ownership: 'plugin' | 'host' = 'plugin'
): Plugin.Object {
  return {
    name: 'keeco-personal-contacts',
    provide: ['personalContacts'],
    inject: ['authorization'],
    apply(ctx) {
      ctx.effect(() => ctx.authorization.evaluator('directory', evaluator));
      if (ownership === 'plugin') ctx.effect(() => () => service.dispose());
      ctx.provide('personalContacts', service);
    }
  };
}
