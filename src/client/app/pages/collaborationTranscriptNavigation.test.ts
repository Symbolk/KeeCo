import { afterEach, expect, it } from 'vitest';
import { openCollaborationTranscriptDetails } from './collaborationTranscriptNavigation';

afterEach(() => {
  document.body.innerHTML = '';
});

it('reveals the owning task and call without opening unrelated process details', () => {
  document.body.innerHTML = `
    <details id="task"><summary>任务过程</summary>
      <details id="call"><summary>写入</summary><button id="decision">批准写入</button></details>
      <details id="other"><summary>阅读</summary></details>
    </details>`;
  openCollaborationTranscriptDetails(document.getElementById('decision')!);
  expect(document.getElementById('task')).toHaveProperty('open', true);
  expect(document.getElementById('call')).toHaveProperty('open', true);
  expect(document.getElementById('other')).toHaveProperty('open', false);
});

it('opens a process targeted directly by the overview', () => {
  document.body.innerHTML = '<details id="process"><summary>执行过程</summary></details>';
  const process = document.getElementById('process')!;
  openCollaborationTranscriptDetails(process);
  expect(process).toHaveProperty('open', true);
});
