# DocOps diagnostic runner

This adapter evaluates KeeCo's existing `packages/evaluation/src/skill-runner.ts`
through the DocOps release's vendored Harbor executor. It imports that policy;
it does not implement a second loop or score Claude Code as KeeCo.

The scope is **KeeCo Skill terminal policy + selected model + upstream document
skills**. The complete Session/Office agent, model gateway, session memory,
multi-agent orchestration, GUI behavior and product authorization flows are not
covered. Claude CLI is an explicitly selected, tool-free model transport using
its already authorized account. These results are experimental diagnostics,
not proof that the full KeeCo product outperforms ReAct.

## Environment and frozen inputs

- Use an isolated Linux amd64 Docker host with Node 24 and Python 3.12+.
- Clone `https://github.com/icip-cas/DocOps` at an explicit commit. Verify the
  package with its `scripts/verify_package.py`.
- Load both base images from the release's `docker/images/amd/` directory.
  Verify its SHA-256 against the Git LFS pointer at the selected commit before
  `docker load`. Record the resulting image ID. Never replace the base image
  silently, and never point the task containers at application databases.
- Install the **vendored** `third_party/harbor` in a dedicated Python virtual
  environment. Keep its resolved dependency list with the run evidence.
- Configure and verify the selected model in Claude CLI. Authentication remains
  on the controller; do not copy credentials into task images, prompts or reports.
- Use a dedicated copy of the CLI binary. Its digest is frozen and checked on
  every call, and automatic updates are disabled for evaluation subprocesses.
- Keep source archives, environments, credentials and run evidence outside
  version control, for example under the ignored `.local/benchmarks` directory.

Also inspect the exact image's runtime dependencies and proxy settings. The
tested release images omit `defusedxml`, PyMuPDF and LibreOffice, and include
loopback proxy addresses. Some copied skills therefore cannot run their usual
scripts or install dependencies without environment changes. Record this
limitation; repair images/networking only in a new, explicitly versioned run.
Do not interpret skill-access scores as a clean measure of skill quality when
required dependencies fail. The report flags observed module/proxy errors.

Build a standalone bundle of the real KeeCo policy from the current workspace:

```sh
node_modules/esbuild/bin/esbuild scripts/benchmarks/docops/worker.ts \
  --bundle --platform=node --format=esm --target=node24 \
  --outfile=.local/benchmarks/docops/worker.mjs
```

Copy that bundle and the Python adapter scripts to the evaluation controller.
Retain the bundle, the source files and their hashes: a Git HEAD alone does not
identify an uncommitted working tree.

## Prepare, calibrate and execute

Run `prepare.py --help` for the required paths. It creates a new plan directory,
never overwrites an existing plan, and selects the first preflight-valid task in sorted order
for each L1/L3/L4 × Excel/Word/PowerPoint/PDF stratum. This is a 12-task diagnostic
subset, selected before observing scores; it does not cover all L4 task families.
Preflight excludes incomplete Docker COPY inputs and tasks that copy
`verifier_expectations` into the agent workspace. Every exclusion and reason is
recorded. Excluded tasks are unsupported here, not model failures; they are not
silently removed from an already-running experiment. A different task list
requires a new plan.

```sh
python prepare.py --source /absolute/docops \
  --source-commit FULL_40_CHARACTER_COMMIT \
  --output /absolute/evidence/run-001 \
  --worker /absolute/worker.mjs --claude /absolute/claude \
  --model MODEL_ID --repeats 1

PYTHONPATH=/absolute/adapter python -m harbor.cli.main run \
  --config /absolute/evidence/run-001/calibration.json
python report.py /absolute/evidence/run-001 --check-calibration

PYTHONPATH=/absolute/adapter python -m harbor.cli.main run \
  --config /absolute/evidence/run-001/job.json
python report.py /absolute/evidence/run-001
```

Only proceed to model runs after all negative calibrations have an actual native
test report and reward zero. This DocOps release ships no positive oracle
solutions. Empty-output calibration does not prove that every positive case can
pass; retain this limitation.

Each task gets a fresh Docker environment. The upstream task, input documents,
native verifier, CPU/memory settings and agent timeout remain intact. The
no-skill arm removes all known copied skill directories before starting the
policy; the skill arm discovers the original files through `/skills`. This
changes runtime skill availability, not the upstream verifier. Neither arm can
read the controller's source/expected answers. Harbor installs `/tests` only
after the agent finishes.

Each trial permits 24 policy model calls, a 180-second timeout per model call,
60 seconds per shell call, and a USD 3 CLI-estimated cost cap. The official
task timeout also applies. Claude CLI cannot attest provider billing; costs and
caps are estimates. No tools/MCP/skills/hooks or persistent sessions are enabled
in the model transport. All terminal commands go through Harbor's container
API. The controller never executes a model-generated shell command.

The default job runs two trials concurrently, one attempt per arm, with no
automatic retries. This is a smoke/diagnostic experiment. Use a new frozen plan
with `--repeats 3` to study repeat reliability. Repeats are not independent tasks;
do not select the best attempt. A missing verdict produces an incomplete score,
not a smaller denominator. Model/protocol failures retain their partial outputs
and native verifier verdicts. Logs and delivered artifacts remain available for
failure analysis and rescoring.

A per-call model deadline is an execution-budget outcome (`model_timeout`),
with the native verdict retained. A broken transport or unavailable binary is
an infrastructure error and prevents a complete capability summary. Interrupted
calls can have unknown billed usage, even when earlier calls have cost records.

After both frozen runs finish, generate an offline paired report:

```sh
python compare.py /absolute/evidence/baseline/report.json \
  /absolute/evidence/candidate/report.json /absolute/evidence/comparison
```

The comparison rejects mismatched tasks, model, images, CLI digest, call budget
or repetitions. Keep the evidence directories alongside the generated HTML so
its native-verifier and trajectory links remain usable. A development rerun on
the same public tasks is not a fresh holdout evaluation.

## Local adapter checks

```sh
python3 -m unittest discover -s scripts/benchmarks/docops -p 'test_*.py'
```

These checks validate result aggregation only. They are not model capability
measurements. The runnable pilot is also separate from the product's registered
`BenchmarkContribution` integration: the current registry accepts Skill
candidates, and this script does not pretend that it has registered a full Agent
evaluation surface.
