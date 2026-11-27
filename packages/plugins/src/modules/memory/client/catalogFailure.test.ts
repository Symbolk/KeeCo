import { expect, it } from 'vitest';
import { memoryStartFailure, memoryStartStages, memoryStartSteps } from './catalogFailure';
import type { MemoryStartStage } from '../public';

const zh = 'zh-CN';
const en = 'en-US';

it('names why a start stopped, with the upstream code when there is one', () => {
  expect(memoryStartFailure({ code: 'process_failed', detail: 'Exit code: 1' }, zh)).toEqual({
    title: '记忆引擎进程启动后退出。',
    detail: 'Exit code: 1'
  });
  // The cause's own code is not repeated as a detail.
  expect(memoryStartFailure({ code: 'engine_unavailable' }, zh)).toEqual({
    title: '记忆引擎未能启用。'
  });
  // A host component that already reports a sentence is quoted, not wrapped in another.
  const portBusy = {
    code: 'listener_failed',
    detail: '本机 MCP 端口不可用，请释放端口后重试。'
  };
  expect(memoryStartFailure(portBusy, zh)).toEqual({ title: portBusy.detail });
  // Whatever reported it, an unconfirmed connection of an earlier process reads the same.
  expect(
    memoryStartFailure({ code: 'engine_failed', detail: 'release_failed cleanup_unconfirmed' }, zh)
  ).toEqual({ title: '上一个进程的记忆连接未能确认已关闭，请稍后重试。' });
  expect(memoryStartFailure({ code: 'never_seen_before' }, zh)).toEqual({
    title: '启动失败，请检查服务状态并重试。'
  });
});

it('follows the interface language', () => {
  expect(memoryStartFailure({ code: 'process_failed' }, en)).toEqual({
    title: 'The memory engine process exited right after starting.'
  });
  expect(
    memoryStartFailure({ code: 'engine_failed', detail: 'release_failed cleanup_unconfirmed' }, en)
  ).toEqual({
    title:
      'The previous process could not confirm its memory connection was closed. Try again later.'
  });
  // A sentence the host reports in Chinese only stays as the detail of its translated category.
  expect(
    memoryStartFailure(
      { code: 'listener_failed', detail: '本机 MCP 端口不可用，请释放端口后重试。' },
      en
    )
  ).toEqual({
    title: 'The local service failed to start.',
    detail: '本机 MCP 端口不可用，请释放端口后重试。'
  });
});

it('shows every stage the host reports, in the order the host runs it', () => {
  const shown = memoryStartSteps.flatMap((step) => step.stages);
  expect([...shown].sort()).toEqual((Object.keys(memoryStartStages) as MemoryStartStage[]).sort());
  expect(shown.indexOf('environment')).toBeLessThan(shown.indexOf('launch'));
  expect(shown.indexOf('connect')).toBeLessThan(shown.indexOf('enable'));
});
