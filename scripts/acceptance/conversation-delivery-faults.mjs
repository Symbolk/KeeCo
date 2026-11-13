import { SessionService } from '@keeco/session';

/** Acceptance-only, pre-commit failure at the original execution port. The real
 * Session authorization, durable queue and retry loop still own every attempt. */
export function injectConversationDeliveryFaults(limit) {
  const deliver = SessionService.prototype.deliver;
  const wrapped = new WeakSet();
  let armed = false;
  let count = 0;
  if (limit > 0) {
    SessionService.prototype.deliver = async function (...args) {
      if (armed && !wrapped.has(this)) {
        wrapped.add(this);
        const submit = this.execution.submitRun.bind(this.execution);
        this.execution.submitRun = async (...input) => {
          if (count < limit) {
            count++;
            throw new Error('acceptance_precommit_delivery_unavailable');
          }
          return submit(...input);
        };
      }
      return deliver.apply(this, args);
    };
  }
  return {
    arm() {
      armed = true;
    },
    get count() {
      return count;
    },
    restore() {
      if (limit > 0) SessionService.prototype.deliver = deliver;
    }
  };
}
