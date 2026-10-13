"""Private NDJSON bridge: BenchFlow owns sandbox/verifier; KeeCo owns the policy.

Only trusted host code sends commands. No provider credentials enter this process.
The control channel uses fd 3; upstream diagnostics remain on stdout/stderr.
"""
import asyncio
import json
import os
import signal
import shlex
import sys
from dataclasses import asdict
from pathlib import Path
from typing import TextIO, TypedDict, cast

from benchflow.rollout.task_runtime import TaskRuntime, TaskRuntimeConfig
from benchflow.task.document import TaskDocument


class Request(TypedDict):
    action: str
    command: str


async def run(config_path: Path, output: TextIO) -> None:
    config = json.loads(config_path.read_text())
    task_path = Path(config['taskPath'])
    document = TaskDocument.from_path(task_path / 'task.md')
    verifier = document.frontmatter.get('verifier', {})
    if verifier.get('type') != 'test-script' or document.frontmatter.get('reviewer'):
        raise ValueError('skillsbench_verifier_unsupported')
    runtime = TaskRuntime(TaskRuntimeConfig(
        task_path=task_path,
        environment='docker',
        sandbox_user='agent',
        job_name=config['executionId'],
        rollout_name=config['executionId'],
        jobs_dir=config['jobsDir'],
        skills_dir=config['skillsDir'] if config['skillMode'] == 'with-skill' else None,
        skill_mode=config['skillMode'],
        runtime_label='keeco-skill-bench-shell-v1',
        config_override={'sandbox': {'docker_image': config['imageRef']}} if config.get('imageRef') else None,
    ))
    current = asyncio.current_task()
    if current is None:
        raise RuntimeError('missing_async_task')
    for signum in (signal.SIGTERM, signal.SIGINT):
        asyncio.get_running_loop().add_signal_handler(signum, current.cancel)

    def emit(value: object) -> None:
        output.write(json.dumps(value) + '\n')
        output.flush()

    try:
        await runtime.start()
        emit({'ready': True, 'prompt': TaskDocument.from_path(task_path / 'task.md').instruction,
              'workspace': runtime.workspace})
        while line := await asyncio.to_thread(sys.stdin.readline):
            request = cast(Request, json.loads(line))
            if request['action'] == 'bash':
                emit(asdict(await runtime.bash(request['command'], timeout_sec=30)))
            elif request['action'] == 'verify':
                # Preserve the agent-visible workspace before native verification tears
                # down the sandbox. ulimit bounds archive size; source/verifier remain
                # separate evidence and are never provided to the policy loop.
                archive = '/tmp/keeco-workspace.tar.gz'
                capture = await runtime.bash(
                    'ulimit -f 131072; tar --exclude=.cache --exclude=.local '
                    '--exclude=.claude --exclude=.agents -czf ' + archive
                    + ' -C ' + shlex.quote(runtime.workspace) + ' .', timeout_sec=30)
                if capture.return_code != 0:
                    raise RuntimeError('workspace_evidence_capture_failed')
                await runtime.env.download_file(archive, Path(config['jobsDir']).parent / 'workspace.tar.gz')
                result = await runtime.verify()
                emit({'reward': result.reward, 'error': result.error,
                      'verifierError': result.verifier_error, 'rolloutDir': str(result.rollout_dir)})
                break
            else:
                raise ValueError('unsupported_bridge_action')
    finally:
        await runtime.close()


if __name__ == '__main__':
    with os.fdopen(3, 'w') as channel:
        asyncio.run(run(Path(sys.argv[1]), channel))
