import type { AssetText, AssetI18n } from '@keeco/contracts';
/**
 * Trusted-bundle authorized model catalog + default-model + readiness entries
 * (phase 5d enterprise, 2026-10-23).
 *
 * SAME OWNERS, no second authority: every answer here is computed from the
 * chat composition's OWN stores (`TrustedChatServices.stores` — the SAME
 * `ModelCatalogService`/catalog store the personal lane dispatches through)
 * and the SAME shared `LocalConnectedModels` registrar the composition wires
 * into its model authority and dispatch client (`TrustedChatServices.
 * connectedModels`). The semantics are the DESKTOP routes' verbatim:
 *
 *  - `model.catalog` — `GET /api/self/v1/models` / `GET /api/v1/models/
 *    available` (`onGETModelsAvailable`): the service's authorized
 *    `listModelsForUser(actor, view, operation)` rows, with the connected
 *    enterprise rows appended under the desktop's exact condition
 *    (`view === 'execution' || (view === 'full' && operation === 'all')`,
 *    `operation !== 'embedding'`) through `connectedModels.views` — the SAME
 *    `ModelView` shape, so the shared selector lists enterprise models with
 *    no personal provider key. Query defaulting is the route's: unknown or
 *    absent `view` → `full`, unknown or absent `operation` → `language` (the
 *    transport drops unrecognized values, which is the same defaulting).
 *
 *  - `model.default.get` / `model.default.save` — `GET`/`POST
 *    /api/self/v1/models/default`: `connectedModels.defaultView(actor,
 *    service, store)` / `service.defaultPreferenceView(actor)` for the read
 *    (the SAME UserDefaultModel wire shape, availability computed from the
 *    live connection, never asserted), and for the save the desktop's split:
 *    a `connected/` identifier routes to `connectedModels.saveDefault` (the
 *    registrar re-resolves the LIVE connection and credential — a revoked
 *    device authorization is a typed refusal, never a stale default), every
 *    other identifier to `service.savePreference({ modelScope: 'personal' })`
 *    with the service's own no-dead-defaults policy. The save then RELOADS
 *    the same view the composer's next read serves, so what returns is what
 *    real admission/dispatch will consume.
 *
 *  - `runtime.modes` — the desktop readiness rule (`resolveReadiness` in
 *    apps/api local-entry): `nativeRuntimeModeReadiness(modelAvailable)`
 *    where model availability is a REAL authorized execution catalog
 *    (`listModelsForUser(actor, 'execution', 'language')`) or a live
 *    connected enterprise model, PLUS the realm's standard fetch facility —
 *    never a saved preference plus ANY provider credential. The mode catalog
 *    is general execution capability: one unavailable saved preference does
 *    not disable the modes while another authorized model remains selectable.
 *
 *  - `agent.catalog` — the ONE built-in agent this runtime itself executes
 *    (the personal-local lane), with `missing` computed from the SAME live
 *    facts as `runtime.modes`. The vocabulary stays `model_configuration`
 *    (no authorized execution model — personal or connected) and
 *    `model_transport` (no fetch facility). Note the trusted row reports the
 *    NATIVE CHAT LANE's readiness; whether a shared UI may SELECT an agent
 *    is a different fact the transport maps truthfully (the trusted
 *    composition resolves no agentId submission — the session run port
 *    answers `agent_selection_unavailable` — so the catalog row is never
 *    presented as a selectable launch).
 *
 * Authorization is by construction, like every entry: the live session is
 * revalidated and the actor derived from it on EVERY call; no caller-supplied
 * tenant/user/account is trusted. The registrar's own live-actor check
 * re-derives the same principal per call, so a session revoked between two
 * calls loses enterprise model authority immediately.
 */
import { ModelAuthorityError } from '@keeco/agent-runtime/portable';
import { isConnectedModel } from '@keeco/execution-plane/portable';
import {
  CatalogError,
  createAdHocModelCall,
  PersonalLocalModelAccessPolicy,
  type CatalogActor,
  type ModelView
} from '@keeco/model-gateway/portable';
import { buildRuntimeModeCatalog, nativeRuntimeModeReadiness } from '@keeco/plugins/builtin/agents';

import { TrustedEntryFailure, type TrustedEntryHandler } from './trusted-engine-core.js';
import type { TrustedChatServices } from './trusted-chat-entries.js';
import type { TrustedAccountView } from './trusted-entries.js';

/** The UserDefaultModel wire shape both default reads answer (desktop parity). */
interface DefaultModelView {
  modelAccessSource?: import('@keeco/contracts').ModelAccessSource | undefined;
  modelOrigin?: import('@keeco/contracts').ModelOrigin | undefined;
  defaultModelId: string;
  effectiveModelId: string | null;
  displayName: AssetText | null;
  i18n?: AssetI18n | undefined;
  available: boolean;
}

/** Match the HTTP JSON projection without carrying optional undefined values into the native ABI. */
export function nativeDefaultModelView(view: DefaultModelView): DefaultModelView {
  return {
    ...(view.modelAccessSource ? { modelAccessSource: view.modelAccessSource } : {}),
    ...(view.modelOrigin ? { modelOrigin: view.modelOrigin } : {}),
    defaultModelId: view.defaultModelId,
    effectiveModelId: view.effectiveModelId,
    displayName: view.displayName,
    ...(view.i18n === undefined ? {} : { i18n: view.i18n }),
    available: view.available
  };
}

/** Narrowing guard for the typed refusal crossing a facts computation. */
const isModelRefusal = (value: unknown): value is TrustedModelRefusal =>
  isObject(value) && value['ok'] === false;

/**
 * The live owner principal every model entry scopes by: derived from the
 * revalidated session, never caller-supplied. `actor` is the SAME non-admin
 * CatalogActor the desktop model routes resolve.
 */
interface ModelOwnerPrincipal {
  accountId: string;
  tenantId: string;
  userId: string;
  actor: CatalogActor;
}

/** The live capability facts the readiness entries share. */
interface ExecutionFacts {
  owner: ModelOwnerPrincipal;
  catalogRows: number;
  connectedRows: number;
  fetchPresent: boolean;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function failInvalid(detail: string): never {
  throw new TrustedEntryFailure('trusted_payload_invalid', detail);
}

/**
 * The model domain's typed refusal — desktop route parity. Like the
 * connection lane's refusals, it crosses as the entry's OWN result (never a
 * generic `trusted_entry_failed` throw) so the transport answers the SAME
 * status and code the desktop model routes do.
 */
interface TrustedModelRefusal {
  ok: false;
  code: string;
  status: number;
  message: string;
}

/**
 * The service's/registrar's OWN verdict, crossed as that typed refusal
 * result: CatalogError keeps its own status+code; a ModelAuthority failure is
 * an authorization verdict (403) or an availability conflict (409). Anything
 * else propagates unchanged — the entry invents no policy.
 */
function refusalOf(error: unknown): TrustedModelRefusal {
  if (error instanceof ModelAuthorityError) {
    return {
      ok: false,
      code: error.code,
      status: error.code === 'model_not_authorized' ? 403 : 409,
      message: error.message
    };
  }
  if (error instanceof CatalogError) {
    return { ok: false, code: error.code, status: error.httpStatus, message: error.message };
  }
  throw error;
}

/**
 * Builds the authorized-model entry handlers. `services` is a GETTER (the
 * engine may suspend/close between calls; the core refuses calls while not
 * initialized); `resolveAccount` revalidates the live session on every call —
 * the same authority `account.current` uses.
 */
export function buildTrustedModelEntries(
  services: () => TrustedChatServices,
  resolveAccount: () => Promise<TrustedAccountView | null>
): Map<string, TrustedEntryHandler> {
  const requireOwner = async () => {
    const account = await resolveAccount();
    if (account === null) {
      throw new TrustedEntryFailure(
        'trusted_entry_failed',
        'no live local account session; bootstrap first'
      );
    }
    if (account.ownerUser === null) {
      throw new TrustedEntryFailure(
        'trusted_entry_failed',
        'the local account has no owner user projection; the model entries require one'
      );
    }
    return {
      accountId: account.accountId,
      tenantId: account.ownerUser.tenantId,
      userId: account.ownerUser.userId,
      actor: {
        tenantId: account.ownerUser.tenantId,
        userId: account.ownerUser.userId,
        admin: false
      } as const
    };
  };

  /**
   * The live capability facts `runtime.modes` and `agent.catalog` share —
   * desktop's exact readiness inputs (authorized execution catalog OR live
   * connected models), plus the realm's fetch facility, which the desktop
   * host always has and a trusted realm may not. A typed catalog/authority
   * failure crosses as the refusal result (same rule as the read entries).
   */
  const executionFacts = async (): Promise<ExecutionFacts | TrustedModelRefusal> => {
    const owner = await requireOwner();
    const chat = services();
    let catalogRows: number;
    try {
      catalogRows = (
        await chat.stores.catalogService.listModelsForUser(owner.actor, 'execution', 'language')
      ).length;
    } catch (error) {
      return refusalOf(error);
    }
    let connectedRows = 0;
    if (chat.connectedModels !== null) {
      try {
        connectedRows = (
          await chat.connectedModels.list({
            tenantId: owner.tenantId,
            userId: owner.userId
          })
        ).length;
      } catch (error) {
        return refusalOf(error);
      }
    }
    return {
      owner,
      catalogRows,
      connectedRows,
      fetchPresent: typeof (globalThis as { fetch?: unknown }).fetch === 'function'
    };
  };

  /** GET /api/self/v1/models semantics (onGETModelsAvailable), verbatim. */
  const modelCatalog: TrustedEntryHandler = async (payload) => {
    if (payload !== null && payload !== undefined) {
      if (!isObject(payload))
        failInvalid('model.catalog takes no payload or { view?, operation? }');
      for (const key of Object.keys(payload)) {
        if (key !== 'view' && key !== 'operation') {
          failInvalid('model.catalog accepts only view and operation');
        }
      }
      const view = payload['view'];
      if (
        view !== null &&
        view !== undefined &&
        view !== 'full' &&
        view !== 'authoring' &&
        view !== 'execution'
      ) {
        failInvalid('model.catalog view must be full, authoring or execution when present');
      }
      const operation = payload['operation'];
      if (
        operation !== null &&
        operation !== undefined &&
        operation !== 'language' &&
        operation !== 'embedding' &&
        operation !== 'all'
      ) {
        failInvalid('model.catalog operation must be language, embedding or all when present');
      }
    }
    const owner = await requireOwner();
    const chat = services();
    // The route's own defaulting: unknown/absent view → full, operation →
    // language (the transport drops unrecognized query values, which lands
    // here as absent — the same result the desktop route computes).
    const rawView = isObject(payload) ? payload['view'] : undefined;
    const rawOperation = isObject(payload) ? payload['operation'] : undefined;
    const view = rawView === 'authoring' || rawView === 'execution' ? rawView : 'full';
    const operation =
      rawOperation === 'embedding' || rawOperation === 'all' ? rawOperation : 'language';
    let rows: ModelView[];
    try {
      rows = await chat.stores.catalogService.listModelsForUser(owner.actor, view, operation);
    } catch (error) {
      return refusalOf(error);
    }
    if (
      chat.connectedModels !== null &&
      (view === 'execution' || (view === 'full' && operation === 'all')) &&
      operation !== 'embedding'
    ) {
      try {
        rows.push(
          ...(await chat.connectedModels.views(
            { tenantId: owner.tenantId, userId: owner.userId },
            operation
          ))
        );
      } catch (error) {
        return refusalOf(error);
      }
    }
    return { models: rows };
  };

  /** GET /api/self/v1/models/default semantics: the live effective default. */
  const modelDefaultGet: TrustedEntryHandler = async (payload) => {
    if (payload !== null && payload !== undefined) {
      failInvalid('model.default.get takes no payload');
    }
    const owner = await requireOwner();
    const chat = services();
    try {
      const view: DefaultModelView =
        chat.connectedModels !== null
          ? await chat.connectedModels.defaultView(
              owner.actor,
              chat.stores.catalogService,
              chat.stores.catalog
            )
          : await chat.stores.catalogService.defaultPreferenceView(owner.actor);
      return nativeDefaultModelView(view);
    } catch (error) {
      return refusalOf(error);
    }
  };

  const checking = new Map<string, Promise<boolean>>();
  const modelCheck: TrustedEntryHandler = async (payload) => {
    if (
      payload != null &&
      (!isObject(payload) ||
        Object.keys(payload).some((key) => key !== 'modelId') ||
        (payload['modelId'] !== undefined &&
          (typeof payload['modelId'] !== 'string' ||
            !payload['modelId'].trim() ||
            payload['modelId'].length > 256)))
    ) {
      failInvalid('model.check accepts only an optional modelId');
    }
    const owner = await requireOwner();
    const chat = services();
    const defaults = await modelDefaultGet(null);
    if (isModelRefusal(defaults)) return defaults;
    const view = defaults as DefaultModelView;
    const identifier =
      isObject(payload) && typeof payload['modelId'] === 'string'
        ? payload['modelId']
        : view.effectiveModelId;
    if (!identifier)
      return {
        ...view,
        status: view.defaultModelId && view.defaultModelId !== 'auto' ? 'unavailable' : 'empty'
      };
    const key = JSON.stringify([owner.accountId, owner.tenantId, owner.userId, identifier]);
    let pending = checking.get(key);
    if (!pending) {
      pending = (async () => {
        const signal = AbortSignal.timeout(30_000);
        const principal = { tenantId: owner.tenantId, userId: owner.userId };
        if (isConnectedModel(identifier) && chat.connectedModels) {
          await chat.connectedModels.completeText(principal, identifier, {
            instruction: 'Reply with OK only.',
            prompt: 'Check model availability.',
            signal
          });
        } else {
          const invoke = createAdHocModelCall({
            store: chat.stores.catalog,
            policy: new PersonalLocalModelAccessPolicy(chat.stores.catalog, async (who) => [who]),
            credentials: chat.stores.credentials
          });
          await invoke({
            ...principal,
            modelIdentifier: identifier,
            generate: {
              transcript: [{ role: 'user', content: 'Reply with OK only.' }],
              tools: [],
              stream: false,
              signal
            }
          });
        }
        return true;
      })()
        .catch(() => false)
        .finally(() => checking.delete(key));
      checking.set(key, pending);
    }
    return {
      ...view,
      checkedModelId: identifier,
      status: (await pending) ? 'available' : 'unavailable'
    };
  };

  /** POST /api/self/v1/models/default semantics: save, then reload the view. */
  const modelDefaultSave: TrustedEntryHandler = async (payload) => {
    if (!isObject(payload)) failInvalid('model.default.save requires { defaultModelId }');
    for (const key of Object.keys(payload)) {
      if (key !== 'defaultModelId') {
        failInvalid('model.default.save accepts only defaultModelId');
      }
    }
    const requested = payload['defaultModelId'];
    if (typeof requested !== 'string' || requested.length === 0 || requested.length > 256) {
      // The shared preferenceUpdateSchema bound (min 1, max 256).
      failInvalid('model.default.save requires a defaultModelId string of 1..256 characters');
    }
    const owner = await requireOwner();
    const chat = services();
    try {
      if (chat.connectedModels !== null && isConnectedModel(requested)) {
        // The registrar re-resolves the LIVE connection and credential: a
        // revoked device authorization is its typed refusal, never a default
        // the next dispatch cannot honor.
        await chat.connectedModels.saveDefault(owner.actor, requested, chat.stores.catalog);
      } else {
        await chat.stores.catalogService.savePreference(owner.actor, {
          modelScope: 'personal',
          defaultModelId: requested
        });
      }
      // Reload through the SAME view the composer's next read serves — the
      // returned identifier is exactly what real admission/dispatch consumes.
      const view: DefaultModelView =
        chat.connectedModels !== null
          ? await chat.connectedModels.defaultView(
              owner.actor,
              chat.stores.catalogService,
              chat.stores.catalog
            )
          : await chat.stores.catalogService.defaultPreferenceView(owner.actor);
      return nativeDefaultModelView(view);
    } catch (error) {
      return refusalOf(error);
    }
  };

  /**
   * The composer's runtime-mode catalog: the SAME registry projection the
   * desktop route serves, availability computed from the SAME live facts
   * (never a preference+credential inference, and never a stricter mobile
   * policy that disables every mode because one saved preference is dead).
   */
  const runtimeModes: TrustedEntryHandler = async (payload) => {
    if (payload !== null && payload !== undefined) {
      failInvalid('runtime.modes takes no payload');
    }
    const facts = await executionFacts();
    if (isModelRefusal(facts)) return facts;
    return buildRuntimeModeCatalog(
      facts.owner.tenantId,
      facts.owner.userId,
      nativeRuntimeModeReadiness(
        facts.fetchPresent && (facts.catalogRows > 0 || facts.connectedRows > 0)
      )
    );
  };

  /**
   * The native agent catalog: the ONE built-in agent this runtime itself
   * executes, with `missing` computed from the same live facts the runtime
   * modes use — never asserted, never a second mobile agent authority.
   */
  const agentCatalog: TrustedEntryHandler = async (payload) => {
    if (payload !== null && payload !== undefined) {
      failInvalid('agent.catalog takes no payload');
    }
    const facts = await executionFacts();
    if (isModelRefusal(facts)) return facts;
    const missing: string[] = [];
    if (facts.catalogRows === 0 && facts.connectedRows === 0) {
      missing.push('model_configuration');
    }
    if (!facts.fetchPresent) {
      missing.push('model_transport');
    }
    return {
      agents: [
        {
          id: 'keeco-agent',
          name: 'KeeCo Agent',
          description: '内置 KeeCo 智能体，运行在本机受信执行域',
          builtIn: true,
          executionAvailable: missing.length === 0,
          missing
        }
      ]
    };
  };

  return new Map<string, TrustedEntryHandler>([
    ['model.catalog', modelCatalog],
    ['model.check', modelCheck],
    ['model.default.get', modelDefaultGet],
    ['model.default.save', modelDefaultSave],
    ['runtime.modes', runtimeModes],
    ['agent.catalog', agentCatalog]
  ]);
}
