import { AutomationError } from '@keeco/automation';
import type { AutomationRouteOptions } from '@keeco/automation/server';
import { ProjectError, type ProjectRepository } from '@keeco/plugins/builtin/sessions';
export { registerAutomationRoutes, type AutomationRouteOptions } from '@keeco/automation/server';

export function automationProjectGuard(
  projects: Pick<ProjectRepository, 'withActiveProject'>
): NonNullable<AutomationRouteOptions['withActiveProject']> {
  return async (actor, projectId, commit) => {
    try {
      return await projects.withActiveProject(actor, projectId, commit);
    } catch (error) {
      if (
        error instanceof ProjectError &&
        (error.code === 'project_denied' || error.code === 'project_archived')
      )
        throw new AutomationError(
          'project_not_accessible',
          403,
          '所属项目不可用，请检查项目状态与访问权限。'
        );
      if (error instanceof ProjectError && error.code === 'project_conflict')
        throw new AutomationError(error.code, 409, error.message);
      throw error;
    }
  };
}
