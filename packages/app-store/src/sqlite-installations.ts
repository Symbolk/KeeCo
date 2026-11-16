import { migratePluginResources } from './plugin-resource-migrations.js';
import { guardedAppStoreDatabase } from './portable-database.js';
import type { AppStoreDatabase as SqliteDatabase } from './portable-database.js';
import { manageLegacyStatements } from './legacy-inventory.js';
import { newEntityId } from '@keeco/ids';
import type { SqliteStatement } from '@keeco/storage';
import {
  appStoreControlInputSchema,
  appStoreInstallationSchema,
  appStoreOwnerSchema,
  appStorePlanInputSchema,
  appStoreConfigurationGraphInputSchema,
  type AppStoreConfigurationGraphInput,
  type AppStoreConfigurationGraph,
  type AppStoreControlInput,
  type AppStoreInstallation,
  type AppStoreInstallationRevision,
  type AppStoreOperation,
  type AppStoreOwner,
  type AppStorePlan,
  type AppStorePlanInput,
  type AppStoreRealizationEvidence,
  type AppStorePreparationTarget,
  type AppStorePreparationScope,
  type AppStorePreparationBinding
} from '@keeco/contracts';
import { AppStoreError } from './catalog.js';
import {
  preparationTarget,
  preparationScope,
  sameTarget,
  scopeCovers,
  graphBindings,
  mergeBindings,
  assertPreparationCapacity
} from './preparation-binding.js';
import type { AppStoreInstallations, AppStoreInstallationResult } from './installations.js';
import { InstallationPlanning, digest, requireId, validate } from './installation-planning.js';
import { InstallationRecords } from './installation-records.js';
import { InstallationPreparation } from './installation-preparation.js';

export class SqliteAppStoreInstallations implements AppStoreInstallations {
  private readonly records: InstallationRecords;
  private readonly planning: InstallationPlanning;
  private readonly preparation: InstallationPreparation;
  private constructor(
    private readonly db: SqliteDatabase,
    private readonly now: () => Date
  ) {
    this.records = new InstallationRecords(db);
    this.planning = new InstallationPlanning(db);
    this.preparation = new InstallationPreparation(this.records, this.planning, now);
  }
  static async open(
    db: SqliteDatabase,
    options?: { now?: () => Date }
  ): Promise<SqliteAppStoreInstallations> {
    await migratePluginResources(db);
    return new SqliteAppStoreInstallations(db, options?.now ?? (() => new Date()));
  }

  async replayCommit(
    owner: AppStoreOwner,
    planId: string,
    key: string
  ): Promise<AppStoreInstallationResult | null> {
    const actor = validate(appStoreOwnerSchema, owner);
    requireId(planId);
    this.key(key);
    return this.records.replay(actor, key, digest({ action: 'commit', planId }));
  }
  async replayControl(
    owner: AppStoreOwner,
    id: string,
    input: AppStoreControlInput
  ): Promise<AppStoreInstallationResult | null> {
    const actor = validate(appStoreOwnerSchema, owner),
      command = validate(appStoreControlInputSchema, input);
    requireId(id);
    return this.records.replay(
      actor,
      command.idempotencyKey,
      digest({ id, action: command.action, expectedRevision: command.expectedRevision })
    );
  }
  async configurationGraph(
    owner: AppStoreOwner,
    input: AppStoreConfigurationGraphInput,
    target: AppStorePreparationTarget
  ): Promise<AppStoreConfigurationGraph> {
    const actor = validate(appStoreOwnerSchema, owner),
      data = validate(appStoreConfigurationGraphInputSchema, input);
    const boundTarget = preparationTarget(target, data.host);
    const installation = await this.selectInstallation(actor, data);
    if (installation?.target && !sameTarget(installation.target, boundTarget))
      throw new AppStoreError('app_store_target_conflict');
    return this.planning.configurationGraph(actor, {
      ...data,
      installationId: installation?.id ?? null
    });
  }

  async createPlan(
    owner: AppStoreOwner,
    input: AppStorePlanInput,
    target: AppStorePreparationTarget,
    excludeItemId?: string
  ): Promise<AppStorePlan> {
    const actor = validate(appStoreOwnerSchema, owner),
      data = validate(appStorePlanInputSchema, input);
    const boundTarget = preparationTarget(target, data.host);
    return this.db.coordinate('app-store:catalog', async () => {
      const installation = await this.selectInstallation(actor, data);
      if (installation?.target && !sameTarget(installation.target, boundTarget))
        throw new AppStoreError('app_store_target_conflict');
      const graph = await this.planning.graph(actor, {
        ...data,
        installationId: installation?.id ?? null
      });
      if (excludeItemId && graph.some((node) => node.itemId === excludeItemId))
        throw new AppStoreError('app_store_not_found');
      const plan = await this.makePlan(actor, data, graph, installation, boundTarget);
      await this.db.transaction([...this.planning.guards(plan), this.planWrite(plan)]);
      return plan;
    });
  }
  getPlan(owner: AppStoreOwner, id: string): Promise<AppStorePlan | null> {
    return this.records.plan(owner, id);
  }
  get(owner: AppStoreOwner, id: string): Promise<AppStoreInstallation | null> {
    return this.records.installation(owner, id);
  }
  getOperation(owner: AppStoreOwner, id: string): Promise<AppStoreOperation | null> {
    return this.records.operation(owner, id);
  }
  async onlyReprepared(owner: AppStoreOwner, id: string, after: number, through: number) {
    if (
      !Number.isSafeInteger(after) ||
      !Number.isSafeInteger(through) ||
      after < 1 ||
      through <= after
    )
      return false;
    // enable rebuilds from the saved graph and checks its digest. An update,
    // disable, uninstall, missing revision or failed preparation breaks continuity.
    const row = (
      await this.db.query(
        `SELECT COUNT(*) AS n, COUNT(DISTINCT control_revision) AS revisions,
      SUM(CASE WHEN phase='succeeded' AND json_extract(record_json,'$.action')='enable' THEN 1 ELSE 0 END) AS prepared
      FROM plugin_resource_install_operations WHERE owner_kind=? AND owner_id=? AND installation_id=?
      AND control_revision>? AND control_revision<=?`,
        [owner.kind, owner.id, id, after, through]
      )
    ).rows[0];
    const n = through - after;
    return (
      !!row && Number(row.n) === n && Number(row.revisions) === n && Number(row.prepared) === n
    );
  }
  getRevision(owner: AppStoreOwner, id: string): Promise<AppStoreInstallationRevision | null> {
    return this.records.revision(owner, id);
  }
  async list(owner: AppStoreOwner, kind?: 'skill' | 'agent'): Promise<AppStoreInstallation[]> {
    const actor = validate(appStoreOwnerSchema, owner);
    return (
      await this.db.query(
        `SELECT ins.record_json FROM plugin_resource_installations ins
          JOIN plugin_resource_items item ON item.id=ins.item_id
          WHERE ins.owner_kind=? AND ins.owner_id=?${kind ? ' AND item.kind=?' : ''}
          ORDER BY ins.rowid`,
        [actor.kind, actor.id, ...(kind ? [kind] : [])]
      )
    ).rows.map((row) => appStoreInstallationSchema.parse(JSON.parse(String(row['record_json']))));
  }

  async commit(
    owner: AppStoreOwner,
    planId: string,
    idempotencyKey: string
  ): Promise<AppStoreInstallationResult> {
    const actor = validate(appStoreOwnerSchema, owner);
    requireId(planId);
    this.key(idempotencyKey);
    const inputDigest = digest({ action: 'commit', planId });
    return this.db.coordinate('app-store:catalog', async () => {
      const replay = await this.records.replay(actor, idempotencyKey, inputDigest);
      if (replay) return replay;
      const plan = await this.records.requirePlan(actor, planId);
      const target = preparationTarget(plan.target, plan.host);
      if (Date.parse(plan.expiresAt) <= this.now().getTime())
        throw new AppStoreError('app_store_plan_expired');
      if (
        (
          await this.db.query('SELECT id FROM plugin_resource_install_operations WHERE plan_id=?', [
            plan.id
          ])
        ).rows.length
      )
        throw new AppStoreError('app_store_revision_conflict');
      const previous = await this.selectInstallation(actor, {
        itemId: plan.itemId,
        installationId: plan.newInstallation ? null : (plan.installationId ?? undefined)
      });
      if (
        (previous?.id ?? null) !== plan.installationId ||
        (previous?.controlRevision ?? 0) !== plan.expectedRevision
      )
        throw new AppStoreError('app_store_revision_conflict');
      if (previous?.target && !sameTarget(previous.target, target))
        throw new AppStoreError('app_store_target_conflict');
      if (previous?.target) await this.rejectPending(previous);
      assertPreparationCapacity(
        mergeBindings(
          previous ? await this.records.outstandingBindings(previous) : [],
          graphBindings(plan.graph)
        )
      );
      await this.planning.revalidate(plan);
      const timestamp = this.now().toISOString(),
        installationId = previous?.id ?? newEntityId(),
        operationId = newEntityId();
      if (plan.expiresAt <= timestamp) throw new AppStoreError('app_store_plan_expired');
      const installation: AppStoreInstallation = {
        id: installationId,
        owner: actor,
        itemId: plan.itemId,
        target,
        versionPolicy: plan.versionPolicy,
        desiredState: 'enabled',
        realizationState: 'pending',
        controlRevision: plan.expectedRevision + 1,
        effectiveRevisionId: previous?.target ? previous.effectiveRevisionId : null,
        admissionOpen: previous?.target ? previous.admissionOpen : false,
        operationId,
        createdAt: previous?.createdAt ?? timestamp,
        updatedAt: timestamp
      };
      const operation = this.operation(
        actor,
        installation,
        plan.id,
        previous && previous.desiredState !== 'uninstalled' ? 'update' : 'install',
        graphBindings(plan.graph)
      );
      const result = { installation, operation };
      const legacyOperation =
        previous && !previous.target
          ? await this.records.operation(actor, previous.operationId)
          : null;
      await this.db.transaction([
        {
          sql: `SELECT id FROM plugin_resource_install_plans WHERE id=? AND json_extract(record_json,'$.expiresAt')>?`,
          params: [plan.id, timestamp],
          expectRows: 1
        },
        ...this.planning.guards(plan),
        ...(legacyOperation && ['pending', 'preparing', 'failed'].includes(legacyOperation.phase)
          ? [
              this.records.operationWrite(
                { ...legacyOperation, phase: 'superseded', leaseUntil: null, updatedAt: timestamp },
                legacyOperation
              )
            ]
          : []),
        this.records.installationWrite(installation, previous),
        this.records.operationWrite(operation, null),
        this.records.command(actor, idempotencyKey, inputDigest, result)
      ]);
      return result;
    });
  }

  async retry(owner: AppStoreOwner, operationId: string): Promise<AppStoreOperation> {
    return this.db.coordinate('app-store:catalog', async () => {
      const operation = await this.records.operation(owner, operationId);
      if (!operation) throw new AppStoreError('app_store_not_found');
      if (!operation.target || !operation.preparationBindings)
        throw new AppStoreError('app_store_target_required');
      const installation = await this.records.requireInstallation(owner, operation.installationId);
      if (
        installation.operationId !== operation.id ||
        installation.controlRevision !== operation.controlRevision ||
        operation.phase !== 'failed'
      )
        throw new AppStoreError('app_store_operation_stale');
      const plan = operation.planId
        ? await this.records.requirePlan(owner, operation.planId)
        : null;
      if (plan) await this.planning.revalidate(plan);
      const timestamp = this.now().toISOString(),
        next = {
          ...operation,
          phase: 'pending' as const,
          leaseUntil: null,
          errorCode: null,
          updatedAt: timestamp
        };
      await this.db.transaction([
        ...(plan ? this.planning.guards(plan) : []),
        this.records.currentGuard(operation),
        this.records.operationWrite(next, operation),
        this.records.installationWrite(
          {
            ...installation,
            realizationState: operation.action === 'uninstall' ? 'uninstalling' : 'pending',
            updatedAt: timestamp
          },
          installation
        )
      ]);
      return next;
    });
  }

  async control(
    owner: AppStoreOwner,
    id: string,
    input: AppStoreControlInput
  ): Promise<AppStoreInstallationResult> {
    const actor = validate(appStoreOwnerSchema, owner),
      command = validate(appStoreControlInputSchema, input);
    requireId(id);
    const inputDigest = digest({
      id,
      action: command.action,
      expectedRevision: command.expectedRevision
    });
    return this.db.coordinate('app-store:catalog', async () => {
      const replay = await this.records.replay(actor, command.idempotencyKey, inputDigest);
      if (replay) return replay;
      const previous = await this.records.requireInstallation(actor, id);
      if (previous.controlRevision !== command.expectedRevision)
        throw new AppStoreError('app_store_revision_conflict');
      if (previous.desiredState === 'uninstalled')
        throw new AppStoreError('app_store_operation_stale');
      if (!previous.target) throw new AppStoreError('app_store_target_required');
      const priorOperation = (await this.records.operation(actor, previous.operationId))!;
      const effective = previous.effectiveRevisionId
        ? await this.records.revision(actor, previous.effectiveRevisionId)
        : null;
      const saved = effective ? await this.records.requirePlan(actor, effective.planId) : null;
      const candidate = priorOperation.planId
        ? await this.records.requirePlan(actor, priorOperation.planId)
        : null;
      if (
        command.action !== 'enable' &&
        [saved, candidate].some((plan) => plan?.graph.some((node) => node.manifest.systemEssential))
      )
        throw new AppStoreError('app_store_system_essential');
      let plan: AppStorePlan | null = null;
      if (command.action === 'enable') {
        await this.rejectPending(previous);
        if (!saved) throw new AppStoreError('app_store_operation_stale');
        // A new internal plan binds the saved graph to this control revision. No mutable head lookup.
        const graph = await this.planning.graph(actor, { ...saved, installationId: previous.id });
        if (digest(graph) !== digest(saved.graph))
          throw new AppStoreError('app_store_version_conflict');
        assertPreparationCapacity(
          mergeBindings(await this.records.outstandingBindings(previous), graphBindings(graph))
        );
        plan = await this.makePlan(actor, saved, graph, previous, previous.target);
      }
      const timestamp = this.now().toISOString();
      const installation: AppStoreInstallation = {
        ...previous,
        controlRevision: previous.controlRevision + 1,
        operationId: newEntityId(),
        versionPolicy: plan?.versionPolicy ?? previous.versionPolicy,
        desiredState:
          command.action === 'enable'
            ? 'enabled'
            : command.action === 'disable'
              ? 'disabled'
              : 'uninstalling',
        realizationState: command.action === 'uninstall' ? 'uninstalling' : 'pending',
        admissionOpen: false,
        updatedAt: timestamp
      };
      let bindings = plan
        ? graphBindings(plan.graph)
        : mergeBindings(
            await this.records.outstandingBindings(previous),
            ['install', 'update', 'enable'].includes(priorOperation.action)
              ? priorOperation.preparationBindings
              : undefined
          );
      // With no acquired resources, preserve an idempotent cleanup locator without
      // resurrecting bindings that an earlier successful cleanup acknowledged.
      if (!bindings.length)
        bindings = mergeBindings(
          priorOperation.preparationBindings,
          saved ? graphBindings(saved.graph) : undefined,
          candidate ? graphBindings(candidate.graph) : undefined
        );
      assertPreparationCapacity(bindings);
      const operation = this.operation(
          actor,
          installation,
          plan?.id ?? null,
          command.action,
          bindings
        ),
        result = { installation, operation };
      await this.db.transaction([
        ...(plan ? [...this.planning.guards(plan), this.planWrite(plan)] : []),
        ...(['pending', 'preparing', 'failed'].includes(priorOperation.phase)
          ? [
              this.records.operationWrite(
                { ...priorOperation, phase: 'superseded', leaseUntil: null, updatedAt: timestamp },
                priorOperation
              )
            ]
          : []),
        this.records.installationWrite(installation, previous),
        this.records.operationWrite(operation, null),
        ...(command.action === 'disable' || command.action === 'uninstall'
          ? manageLegacyStatements(installation, timestamp)
          : []),
        this.records.command(actor, command.idempotencyKey, inputDigest, result)
      ]);
      return result;
    });
  }

  async getAdmittedRevision(
    owner: AppStoreOwner,
    id: string,
    inputScope: AppStorePreparationScope,
    revisionId?: string
  ): Promise<AppStoreInstallationRevision | null> {
    const scope = preparationScope(inputScope);
    return this.db.coordinate('app-store:catalog', async () => {
      const installation = await this.records.installation(owner, id);
      // A pending/failed update does not disable an already effective binding.
      if (
        !installation ||
        installation.desiredState !== 'enabled' ||
        !installation.admissionOpen ||
        !installation.effectiveRevisionId
      )
        return null;
      const revision = await this.records.revision(
        owner,
        revisionId ?? installation.effectiveRevisionId
      );
      if (!revision || revision.installationId !== installation.id) return null;
      const plan = await this.records.requirePlan(owner, revision.planId);
      if (
        plan.itemId !== installation.itemId ||
        !scopeCovers(scope, owner, installation.target, graphBindings(plan.graph)) ||
        !sameTarget(plan.target, installation.target) ||
        !sameTarget(revision.evidence.preparation?.target, installation.target)
      )
        return null;
      try {
        await this.planning.revalidateEffective(plan);
      } catch (error) {
        if (error instanceof AppStoreError) return null;
        throw error;
      }
      return revision;
    });
  }
  async withUseCommitGuard<T>(
    expected: AppStoreInstallation,
    scope: AppStorePreparationScope,
    task: () => Promise<T>,
    revisionId?: string
  ): Promise<T> {
    return guardedAppStoreDatabase(this.db).withCommitGuard(
      await this.useCommitGuards(expected, scope, revisionId),
      task
    );
  }
  /** Portable atomic consumers prepend these exact authority predicates to their own batch.
   * They must execute the predicates and mutation in ONE database transaction. */
  async useCommitGuards(
    expected: AppStoreInstallation,
    scope: AppStorePreparationScope,
    revisionId?: string
  ): Promise<import('@keeco/storage').SqliteStatement[]> {
    const revision = await this.getAdmittedRevision(expected.owner, expected.id, scope, revisionId);
    if (!revision || revision.id !== (revisionId ?? expected.effectiveRevisionId))
      throw new AppStoreError('app_store_operation_stale');
    const plan = await this.records.requirePlan(expected.owner, revision.planId);
    return [
      {
        sql: 'SELECT id FROM plugin_resource_installations WHERE id=? AND owner_kind=? AND owner_id=? AND record_json=?',
        repeatableRead: true,
        beforeCommit: true,
        params: [expected.id, expected.owner.kind, expected.owner.id, JSON.stringify(expected)],
        expectRows: 1
      },
      {
        sql: 'SELECT r.id FROM plugin_resource_install_revisions r JOIN plugin_resource_installations i ON i.id=r.installation_id WHERE r.id=? AND r.installation_id=? AND i.owner_kind=? AND i.owner_id=? AND r.record_json=?',
        params: [
          revision.id,
          expected.id,
          expected.owner.kind,
          expected.owner.id,
          JSON.stringify(revision)
        ],
        expectRows: 1,
        repeatableRead: true,
        beforeCommit: true
      },
      ...this.planning
        .guards(plan, { installationId: expected.id, revisionId: revision.id })
        .map((guard) => ({ ...guard, beforeCommit: true as const }))
    ];
  }

  claimPreparation(
    leaseMs: number,
    scope: AppStorePreparationScope,
    installationId?: string
  ): Promise<AppStoreOperation | null> {
    return this.preparation.claim(leaseMs, scope, installationId);
  }
  withPreparationCommitGuard<T>(
    expected: AppStoreOperation,
    scope: AppStorePreparationScope,
    task: () => Promise<T>
  ): Promise<T> {
    return this.preparation.consume(expected, scope, task);
  }
  renewPreparation(
    id: string,
    attempt: number,
    leaseMs: number,
    scope: AppStorePreparationScope
  ): Promise<boolean> {
    return this.preparation.renew(id, attempt, leaseMs, scope);
  }
  completePreparation(
    id: string,
    attempt: number,
    evidence: AppStoreRealizationEvidence,
    scope: AppStorePreparationScope
  ): Promise<boolean> {
    return this.preparation.complete(id, attempt, evidence, scope);
  }
  failPreparation(
    id: string,
    attempt: number,
    errorCode: string,
    scope: AppStorePreparationScope
  ): Promise<boolean> {
    return this.preparation.fail(id, attempt, errorCode, scope);
  }

  private async rejectPending(installation: AppStoreInstallation): Promise<void> {
    const operation = (await this.records.operation(installation.owner, installation.operationId))!;
    if (operation.phase === 'pending' || operation.phase === 'preparing')
      throw new AppStoreError('app_store_operation_pending');
  }
  private key(value: string): void {
    if (typeof value !== 'string' || !value.trim() || value.length > 200)
      throw new AppStoreError('app_store_invalid');
  }
  private async selectInstallation(
    owner: AppStoreOwner,
    input: { itemId: string; installationId?: string | null | undefined }
  ) {
    const selected = await this.records.byItem(owner, input.itemId, input.installationId);
    if (input.installationId === null) {
      const item = (
        await this.db.query('SELECT kind FROM plugin_resource_items WHERE id=?', [input.itemId])
      ).rows[0];
      if (item?.['kind'] === 'system-app' && (await this.records.byItem(owner, input.itemId)))
        throw new AppStoreError('app_store_product_managed');
    }
    return selected;
  }

  private async makePlan(
    owner: AppStoreOwner,
    input: AppStorePlanInput,
    graph: AppStorePlan['graph'],
    installation: AppStoreInstallation | null,
    target: AppStorePreparationTarget
  ): Promise<AppStorePlan> {
    const createdAt = this.now().toISOString();
    const snapshot = {
      itemId: input.itemId,
      versionId: input.versionId,
      host: input.host,
      target,
      versionPolicy: input.versionPolicy,
      configuration: input.configuration,
      id: newEntityId(),
      owner,
      installationId: installation?.id ?? null,
      ...(input.installationId === null && !installation ? { newInstallation: true as const } : {}),
      expectedRevision: installation?.controlRevision ?? 0,
      requiresPublishedHead: await this.planning.requiresPublishedHead(
        owner,
        input.itemId,
        graph,
        installation?.id ?? null
      ),
      graph,
      createdAt,
      expiresAt: new Date(Date.parse(createdAt) + 300000).toISOString()
    };
    return { ...snapshot, digest: digest(snapshot) };
  }
  private planWrite(plan: AppStorePlan): SqliteStatement {
    return {
      sql: 'INSERT INTO plugin_resource_install_plans(id,owner_kind,owner_id,item_id,record_json) VALUES(?,?,?,?,?)',
      params: [plan.id, plan.owner.kind, plan.owner.id, plan.itemId, JSON.stringify(plan)],
      expectRows: 1
    };
  }
  private operation(
    owner: AppStoreOwner,
    installation: AppStoreInstallation,
    planId: string | null,
    action: AppStoreOperation['action'],
    preparationBindings: AppStorePreparationBinding[]
  ): AppStoreOperation {
    return {
      id: installation.operationId,
      installationId: installation.id,
      owner,
      planId,
      target: installation.target,
      preparationBindings,
      action,
      phase: 'pending',
      controlRevision: installation.controlRevision,
      attempt: 0,
      leaseUntil: null,
      errorCode: null,
      createdAt: installation.updatedAt,
      updatedAt: installation.updatedAt
    };
  }
}
