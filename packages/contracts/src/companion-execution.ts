import { companionSettingsSchema } from './companion-settings.js';
import { companionTaskAllows, h2hAllows } from './h2h.js';

/** Store-provided facts from the source input and current account alias, never UI/model input. */
export function companionBindingAllowed(
  binding:
    | { agent?: unknown; graph?: unknown; tools: readonly { capability: string }[] }
    | null
    | undefined,
  facts:
    | {
        authority_ceiling?: unknown;
        settings?: unknown;
        revision?: unknown;
        account_id?: unknown;
        owner_id?: unknown;
        legacy_owner_id?: unknown;
      }
    | undefined
): boolean {
  if (!binding || binding.agent || binding.graph) return false;
  try {
    const raw = facts?.authority_ceiling;
    const ceiling = (typeof raw === 'string' ? JSON.parse(raw) : raw) as
      | {
          companionPolicy?: {
            accountId?: string;
            ownerId?: string;
            revision: number;
            continuous?: true;
          };
        }
      | undefined;
    const stamp = ceiling?.companionPolicy;
    if (!stamp) return binding.tools.every((tool) => h2hAllows(tool.capability));
    if (Boolean(stamp.accountId) === Boolean(stamp.ownerId)) return false;
    const sameOwner =
      typeof facts?.owner_id === 'string'
        ? stamp.ownerId === facts.owner_id ||
          (typeof stamp.accountId === 'string' && facts.legacy_owner_id === facts.owner_id)
        : typeof facts?.account_id === 'string' && stamp.accountId === facts.account_id;
    const settings = companionSettingsSchema.parse(JSON.parse(String(facts?.settings)));
    return (
      sameOwner &&
      stamp.revision === Number(facts?.revision) &&
      settings.enabled &&
      (stamp.continuous !== true || settings.continuous) &&
      settings.observation.mode === 'manual' &&
      !settings.information.length &&
      !settings.home.enabled &&
      binding.tools.every((tool) => companionTaskAllows(tool.capability, settings.delegatedTools))
    );
  } catch {
    return false;
  }
}
