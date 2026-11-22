"""Harbor adapter for KeeCo's actual bounded Skill benchmark executor.

This is NOT the full Session/Office agent. Claude CLI is a tool-free model
transport, not the task-solving agent. No provider secrets enter task containers.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import signal
import traceback
from pathlib import Path

from harbor.agents.base import BaseAgent
from harbor.models.agent.context import AgentContext


class KeeCoSkillShell(BaseAgent):
    def name(self) -> str:
        return "keeco-skill-shell-" + self.mode

    def version(self) -> str:
        return "1:" + hashlib.sha256(self.worker.read_bytes()).hexdigest()

    def __init__(self, *args, worker: str, claude: str, node: str = "node",
                 mode: str = "no-skill", max_calls: int = 24,
                 call_timeout: int = 180, trial_cost_limit: float = 3.0,
                 **kwargs):
        self.worker = Path(worker).resolve()
        self.claude = str(Path(claude).resolve(strict=True))
        self.claude_digest = hashlib.sha256(Path(self.claude).read_bytes()).hexdigest()
        self.node = node
        self.mode = mode
        self.max_calls = int(max_calls)
        self.call_timeout = int(call_timeout)
        self.trial_cost_limit = float(trial_cost_limit)
        if mode not in ("no-skill", "with-skill"):
            raise ValueError("unsupported_skill_mode")
        super().__init__(*args, **kwargs)

    async def setup(self, environment):
        # The official no-skill materializer removes these COPY directives. Here
        # both arms share the exact image and delete only the copied skill trees.
        if self.mode == "no-skill":
            await environment.exec(command=(
                "rm -rf /skills /root/.claude/skills /root/.codex/skills "
                "/root/.opencode/skill /root/.goose/skills /root/.factory/skills "
                "/root/.agents/skills /root/.gemini/skills"
            ))
        await environment.exec(command="mkdir -p /root/submission")

    @staticmethod
    async def stop(process):
        if process.returncode is None:
            try:
                os.killpg(process.pid, signal.SIGTERM)
            except ProcessLookupError:
                return
            try:
                await asyncio.wait_for(process.wait(), 5)
            except asyncio.TimeoutError:
                os.killpg(process.pid, signal.SIGKILL)
                await process.wait()

    async def model(self, instructions, prompt, context, index):
        if (context.cost_usd or 0) >= self.trial_cost_limit:
            raise RuntimeError("evaluation_estimated_cost_budget_exhausted")
        if hashlib.sha256(Path(self.claude).read_bytes()).hexdigest() != self.claude_digest:
            raise RuntimeError("model_transport_binary_drift")
        # Use the already authorized CLI account. Built-in tools, MCP, automatic
        # context, hooks, plugins and persistence are disabled. Prompt travels on
        # stdin, never via shell interpolation. Only this process sees auth.
        args = [self.claude, "-p", "--model", self.model_name,
                "--safe-mode", "--tools", "", "--strict-mcp-config",
                "--disable-slash-commands", "--no-session-persistence",
                "--setting-sources", "user", "--effort", "high",
                "--output-format", "json", "--system-prompt", "\n\n".join(instructions),
                "--max-budget-usd", str(max(0.01, self.trial_cost_limit - (context.cost_usd or 0)))]
        process = await asyncio.create_subprocess_exec(
            *args, cwd=self.logs_dir, stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            start_new_session=True,
            env={**os.environ, "DISABLE_AUTOUPDATER": "1"},
        )
        try:
            stdout, stderr = await asyncio.wait_for(
                process.communicate(prompt.encode()), self.call_timeout)
        finally:
            await self.stop(process)
        # CLI JSON has no credentials. Do not persist the provider environment.
        (self.logs_dir / f"model-{index:03d}.json").write_bytes(stdout)
        (self.logs_dir / f"model-{index:03d}.stderr").write_bytes(stderr)
        if process.returncode:
            raise RuntimeError(f"model_transport_exit_{process.returncode}")
        answer = json.loads(stdout)
        usage = answer.get("usage", {})
        inputs = sum(usage.get(k, 0) or 0 for k in (
            "input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"))
        outputs = usage.get("output_tokens", 0) or 0
        context.n_input_tokens = (context.n_input_tokens or 0) + inputs
        context.n_output_tokens = (context.n_output_tokens or 0) + outputs
        context.n_cache_tokens = (context.n_cache_tokens or 0) + (usage.get("cache_read_input_tokens", 0) or 0)
        context.cost_usd = (context.cost_usd or 0) + (answer.get("total_cost_usd", 0) or 0)
        if answer.get("is_error") or answer.get("subtype") != "success":
            raise RuntimeError("model_transport_unsuccessful")
        models = sorted(answer.get("modelUsage", {}))
        if models != [self.model_name]:
            raise RuntimeError("evaluation_model_drift")
        return {"content": answer["result"], "totalTokens": inputs + outputs,
                "modelFingerprint": "claude-cli:" + self.model_name}

    async def run(self, instruction, environment, context: AgentContext):
        self.logs_dir.mkdir(parents=True, exist_ok=True)
        context.metadata = {"runtimeScope": "keeco.skill-bench-shell/v1",
                            "fullSessionAgent": False, "skillMode": self.mode,
                            "costBasis": "CLI estimate; provider billed cost unknown",
                            "maxCalls": self.max_calls, "executionStatus": "running"}
        context.metadata["claudeSha256"] = self.claude_digest
        skill = ("Document-operation skills are available under /skills. Discover and read "
                 "the SKILL.md files relevant to this task before editing native documents.")
        candidate = {"mode": self.mode, "instruction": skill if self.mode == "with-skill" else "",
                     "digest": hashlib.sha256(skill.encode()).hexdigest(), "snapshotDigest": self.version()}
        # Worker itself receives no provider env and has no task filesystem access.
        worker = await asyncio.create_subprocess_exec(
            self.node, str(self.worker), cwd=self.logs_dir,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE, start_new_session=True,
            limit=4 * 1024 * 1024,
            env={"PATH": os.environ.get("PATH", "/usr/bin:/bin")},
        )
        async def send(value):
            worker.stdin.write((json.dumps(value) + "\n").encode())
            await worker.stdin.drain()
        await send({"candidate": candidate, "instruction": instruction,
                    "maxCalls": self.max_calls, "timeoutMs": 1200000})
        model_calls = 0
        trajectory = self.logs_dir / "keeco-trajectory.jsonl"
        try:
            with trajectory.open("w") as log:
                while line := await worker.stdout.readline():
                    event = json.loads(line)
                    log.write(json.dumps(event, ensure_ascii=False) + "\n")
                    log.flush()
                    kind = event["kind"]
                    if kind in ("trace",):
                        continue
                    if kind == "completed":
                        context.metadata.update(executionStatus="finished", result=event["result"])
                        break
                    if kind == "failed":
                        context.metadata.update(executionStatus="agent_error", error=event["error"])
                        break  # Harbor still evaluates partial/missing artifacts.
                    try:
                        if kind == "model":
                            model_calls += 1
                            value = await self.model(**event["input"], context=context, index=model_calls)
                        elif kind == "execute":
                            result = await environment.exec(command=event["input"]["command"], timeout_sec=60)
                            value = result.model_dump()
                        else:
                            raise RuntimeError("unknown_bridge_request")
                        await send({"value": value})
                    except Exception as error:
                        with (self.logs_dir / "adapter-errors.log").open("a") as errors:
                            errors.write(traceback.format_exc() + "\n")
                        message = str(error) or type(error).__name__
                        if kind == "model":
                            context.metadata["transportError"] = message
                        await send({"error": message})
                else:
                    context.metadata.update(executionStatus="agent_error", error="worker_closed")
        finally:
            await self.stop(worker)
            context.metadata["modelCalls"] = model_calls
            (self.logs_dir / "keeco-context.json").write_text(context.model_dump_json(indent=2))
