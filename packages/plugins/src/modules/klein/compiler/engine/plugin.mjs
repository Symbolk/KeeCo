export default {
  name: 'compiled-workflow',
  inject: ['tools', 'sessionBrowser'],
  apply(ctx) {
    const browser = ctx.get('sessionBrowser');
    ctx.tools.bind('run_workflow', () => browser.runWorkflow());
  }
};
