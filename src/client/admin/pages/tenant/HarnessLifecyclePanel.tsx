import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * B09: unified harness lifecycle panel (handoff C12/B09). Read-only display
 * of desired/observed state, pending operations, generation runtime states,
 * release-failure cleanup tasks, restart-required outcomes, and the
 * desired-vs-effective configuration difference — the API route projects
 * them from the durable 0146 tables; this surface activates nothing.
 */

interface HarnessLifecycleStatus {
  installations: readonly {
    installationId: string;
    packageKey: string;
    packageVersion: string;
    desiredState: string;
    observedState: string;
    controlVersion: number;
    updatedAt: string;
    pendingOperations: readonly {
      operationId: string;
      kind: string;
      phase: string;
      startedAt: string;
    }[];
    generation?: {
      publicationId: string;
      generationId: string | null;
      state: string;
      ownerFence: string;
    };
    configuration?: { revisionId: string; desired: boolean; effective: boolean; differs: boolean };
  }[];
  cleanupTasks: readonly { resource_key: string; stage: string; last_error: string | null }[];
  restartRequired: readonly { operationId: string; installationId: string; outcome: unknown }[];
}

export function HarnessLifecyclePanel({ tenantId }: { tenantId: string }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<HarnessLifecycleStatus | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch('/api/v1/plugin-harness/lifecycle-status', {
          credentials: 'same-origin'
        });
        if (!response.ok) throw new Error(String(response.status));
        const body = (await response.json()) as HarnessLifecycleStatus;
        // A 200 body without the projected 0146 fields (older backend, gateway
        // rewrite) must degrade to the unavailable state, never crash the page.
        if (
          !body ||
          !Array.isArray(body.installations) ||
          !Array.isArray(body.cleanupTasks) ||
          !Array.isArray(body.restartRequired)
        ) {
          if (!cancelled) setFailed(true);
          return;
        }
        if (!cancelled) setStatus(body);
      } catch {
        if (!cancelled) setFailed(true);
      }
    };
    void load();
    const timer = setInterval(load, 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [tenantId]);
  if (failed)
    return (
      <section className="harness-lifecycle-panel">
        <h3>{t('pluginHarness.panel.title', { defaultValue: '运行宿主生命周期' })}</h3>
        <p>
          {t('pluginHarness.panel.unavailable', {
            defaultValue: '统一生命周期状态在此部署不可用。'
          })}
        </p>
      </section>
    );
  if (!status) return null;
  return (
    <section className="harness-lifecycle-panel">
      <h3>{t('pluginHarness.panel.title', { defaultValue: '运行宿主生命周期' })}</h3>
      {status.cleanupTasks.length > 0 && (
        <p className="harness-cleanup-warning">
          {t('pluginHarness.panel.cleanup', {
            defaultValue: `有 ${status.cleanupTasks.length} 个未完成的资源清理（释放失败或中断），对应资源仍被持有。`
          })}
        </p>
      )}
      {status.restartRequired.length > 0 && (
        <p className="harness-restart-warning">
          {t('pluginHarness.panel.restart', {
            defaultValue: `${status.restartRequired.length} 个操作等待重启生效；当前版本继续运行。`
          })}
        </p>
      )}
      <table className="harness-lifecycle-table">
        <thead>
          <tr>
            <th>{t('pluginHarness.table.package', { defaultValue: '插件' })}</th>
            <th>{t('pluginHarness.table.desired', { defaultValue: '期望' })}</th>
            <th>{t('pluginHarness.table.observed', { defaultValue: '观察' })}</th>
            <th>{t('pluginHarness.table.pending', { defaultValue: '进行中' })}</th>
            <th>{t('pluginHarness.table.generation', { defaultValue: '运行代次' })}</th>
            <th>{t('pluginHarness.table.config', { defaultValue: '配置' })}</th>
          </tr>
        </thead>
        <tbody>
          {status.installations.map((row) => (
            <tr key={row.installationId}>
              <td>
                {row.packageKey}@{row.packageVersion}
              </td>
              <td>{row.desiredState}</td>
              <td>{row.observedState}</td>
              <td>
                {row.pendingOperations.length > 0
                  ? row.pendingOperations
                      .map((operation) => `${operation.kind}:${operation.phase}`)
                      .join(', ')
                  : '—'}
              </td>
              <td>
                {row.generation
                  ? `${row.generation.state}${
                      row.generation.state === 'draining' || row.generation.state === 'releasing'
                        ? t('pluginHarness.table.draining', { defaultValue: '（排空中）' })
                        : ''
                    }`
                  : '—'}
              </td>
              <td>
                {row.configuration
                  ? row.configuration.differs
                    ? t('pluginHarness.table.configDiffers', { defaultValue: '已保存未生效' })
                    : t('pluginHarness.table.configEffective', { defaultValue: '已生效' })
                  : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
