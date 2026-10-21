// Controlled first-party peer: real SDK/stdio, no provider or business data.
import { agent, methods, ndJsonStream, RequestError } from '@agentclientprotocol/sdk';
import { Readable, Writable } from 'node:stream';
const mode = process.argv[2];
const app = agent({ name: 'configuration-acceptance' });
const options = (value = 'fast') => [
  {
    id: 'model',
    name: '模型',
    type: 'select',
    currentValue: value,
    options: [
      { value: 'fast', name: '快速' },
      { value: 'careful', name: '仔细' },
      { value: 'notified', name: '执行端更新' }
    ]
  }
];
app.onRequest(methods.agent.initialize, () => ({ protocolVersion: 1, agentCapabilities: {} }));
app.onRequest(methods.agent.session.new, () => ({
  sessionId: 'peer-session',
  ...(mode === 'unsupported' ? {} : { configOptions: options() })
}));
app.onRequest(methods.agent.session.setConfigOption, async (ctx) => {
  if (mode === 'reject')
    throw RequestError.invalidParams({}, 'Do not persist this private peer error');
  if (mode === 'exit') process.exit(7);
  if (mode === 'timeout') await new Promise((resolve) => setTimeout(resolve, 300));
  if (mode === 'race' || mode === 'invalid-notification') {
    await ctx.client.notify(methods.client.session.update, {
      sessionId: ctx.params.sessionId,
      update: {
        sessionUpdate: 'config_option_update',
        configOptions:
          mode === 'invalid-notification' ? [...options(), ...options()] : options('notified')
      }
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  return { configOptions: options(mode === 'different' ? 'fast' : ctx.params.value) };
});
app.connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
