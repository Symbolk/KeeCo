/* eslint-disable no-await-in-loop */
// A5: AI4S data-ingest + positive re-run entry for the 4 data-backed projects.
//
//   node --import tsx scripts/acceptance/ai4s-data-rerun.mjs --project 06
//   node --import tsx scripts/acceptance/ai4s-data-rerun.mjs --project all \
//        --evidence .local/ai4s-rerun
//
// One shared entry; --project selects 06 | 03 | 05 | 08 (or `all`).
//
// Data path mapping (本机 D:\lel_work  <->  远端 /data/ai4s_code):
//   06  publish 根        <local>/ai4s_code/projects/06_space_data_quality/publish
//                         <remote>/data/ai4s_code/projects/06_space_data_quality/publish
//   03  topics 正式语料    <local>/ai4s_code/projects/03_multiagent_verification/topics
//                         <remote>/data/ai4s_code/projects/03_multiagent_verification/topics
//   05  真实资料 data_root <local>/ai4s_code/projects/05_equity_valuation/data
//                         <remote>/data/ai4s_code/projects/05_equity_valuation/data
//   08  官方 STEP 文件    <local>/ai4s_code/projects/08_impeller_process_params/fixtures/impeller_AL_300.step
//                         <remote>/data/ai4s_code/projects/08_impeller_process_params/fixtures/impeller_AL_300.step
//
// Data NOT required to be present for this script to run: missing data is
// reported as dataReady=false with the exact local/remote placement paths,
// instead of crashing. When data is present it self-starts serve.py, sends the
// positive SendMessage task, polls to terminal, and writes the result JSON.
//
// Reuses the same serve-start / rpc / poll helpers as ai4s-plugin-a2a-real.mjs
// (minimal copy, dependency-free) so behavior matches the E-stage acceptance.
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile, access, readdir, stat } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, '../..');
const AI4S = join(REPO, 'ai4s_code', 'projects');
const ai4sRoot = join(REPO, 'ai4s_code');

const LOCAL_WORK = process.env.AI4S_LOCAL_WORK ?? 'D:\\lel_work';
const REMOTE_BASE = '/data/ai4s_code';

// ---- arg parsing ----
const argv = process.argv.slice(2);
function argValue(flag, def) {
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
}
const projectSel = argValue('--project', 'all');
const evidence = resolve(argValue('--evidence', '.local/ai4s-rerun'));
const dataOverride = {};
for (const p of ['06', '03', '05', '08']) {
  const v = argValue(`--data-${p}`, null);
  if (v) dataOverride[p] = resolve(v);
}

const log = (...a) => console.log('[ai4s-rerun]', ...a);
const wait = (ms) => new Promise((d) => setTimeout(d, ms));

// ---- project table -------------------------------------------------------
// dataRel: path under LOCAL_WORK/ai4s_code/... where the real data must be placed.
// serveArgs(topicsRoot): argv for serve.py (always --port explicit, except 09).
// task(dataPath): positive SendMessage JSON payload.
const PROJECTS = {
  '06': {
    id: '06', provider: 'ai4s-space-data-quality', port: 18006,
    dir: '06_space_data_quality',
    dataRel: 'ai4s_code/projects/06_space_data_quality/publish',
    dataDesc: '官方 30 包 publish 根（每包 AIA_AR_sample_* 等含 data/*.png + label/*.png.json）',
    serveArgs: () => ['serve.py', '--port', '18006'],
    task: (p) => ({ root: p }),
    expect: 'completed', pollMs: 300,
    validate: validate06Publish
  },
  '03': {
    id: '03', provider: 'ai4s-multiagent-verification', port: 18003,
    dir: '03_multiagent_verification',
    dataRel: 'ai4s_code/projects/03_multiagent_verification/topics',
    dataDesc: '正式语料 topics 根（每专题子目录含 raw_documents.json + conclusions.json）',
    serveArgs: (topicsRoot) => ['serve.py', '--port', '18003', '--topics-root', topicsRoot],
    task: () => ({
      topic: process.env.AI4S_TOPIC ?? '<专题目录名>',
      question: process.env.AI4S_QUESTION ?? '请替换为正式语料中的待核验问题'
    }),
    expect: 'completed', pollMs: 180
  },
  '05': {
    id: '05', provider: 'ai4s-equity-valuation', port: 18005,
    dir: '05_equity_valuation',
    dataRel: 'ai4s_code/projects/05_equity_valuation/data',
    dataDesc: '真实资料 data_root（被投企业报表/估值底稿目录）',
    serveArgs: () => ['serve.py', '--port', '18005'],
    task: (p) => ({
      target: process.env.AI4S_TARGET ?? '<被投企业名称>',
      data_root: p
    }),
    expect: 'completed', pollMs: 180
  },
  '08': {
    id: '08', provider: 'ai4s-impeller-process', port: 18008,
    dir: '08_impeller_process_params',
    dataRel: 'ai4s_code/projects/08_impeller_process_params/fixtures/impeller_AL_300.step',
    dataDesc: '官方 STEP 源文件（ISO-10303-21）；model 动作实际消费同名 .stl（STEP 网格化产物，由 python fixtures/_build.py 生成）',
    serveArgs: () => ['serve.py', '--port', '18008'],
    task: (p) => ({ action: 'model', path: p.replace(/\.step$/, '.stl') }),
    twoStepOptimize: true,
    expect: 'completed', pollMs: 180,
    ensureFixtures: ensure08Fixtures
  }
};

// ---- validators / fixture builders ---------------------------------------
async function validate06Publish(root) {
  // walk one level; every dataset-family dir must contain data/ and label/
  const entries = await readdir(root, { withFileTypes: true });
  const families = entries.filter((e) => e.isDirectory() && /^[A-Z]+_sample_/.test(e.name));
  if (families.length === 0) return { ok: false, reason: `publish 根下未发现 AIA_AR_sample_* 等数据包目录：${root}` };
  let packages = 0;
  const missing = [];
  for (const fam of families) {
    const dir = join(root, fam.name);
    const sub = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const s of sub) {
      if (!s.isDirectory()) continue;
      const p = join(dir, s.name);
      const has = async (x) => await access(join(p, x)).then(() => true).catch(() => false);
      if ((await has('data')) && (await has('label'))) packages += 1;
      else missing.push(p);
    }
  }
  return { ok: packages > 0, packages, missing: missing.slice(0, 5),
    reason: packages > 0 ? `发现 ${packages} 个结构完整数据包` : '无结构完整的数据包（缺 data/ 或 label/）' };
}

async function ensure08Fixtures(projectDir) {
  // if kb/ or the STEP is missing, run the self-contained generator
  const kb = join(projectDir, 'fixtures', 'kb');
  const step = join(projectDir, 'fixtures', 'impeller_AL_300.step');
  const ready = await access(step).then(() => true).catch(() => false)
    && (await readdir(kb).then((l) => l.length > 0).catch(() => false));
  if (ready) return { ran: false, note: 'fixtures 已就绪' };
  log('08 fixtures 缺失，运行 python fixtures/_build.py');
  await new Promise((res, rej) => {
    const p = spawn('python', ['fixtures/_build.py'], { cwd: projectDir });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('exit', (code) => (code === 0 ? res() : rej(new Error(`_build.py exit ${code}: ${err.slice(-400)}`))));
  });
  return { ran: true, note: '已运行 _build.py 生成等价算例' };
}

// ---- A2A helpers (minimal copy, matches E-stage acceptance) ---------------
async function rpc(port, method, params, id = 'r1') {
  const res = await fetch(`http://127.0.0.1:${port}/a2a/v1`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params })
  });
  return res.json();
}
async function getCard(port) {
  const res = await fetch(`http://127.0.0.1:${port}/a2a/agent-card.json`);
  if (res.status !== 200) throw new Error(`card ${port} status ${res.status}`);
  return res.json();
}
async function waitTerminal(port, taskId, timeoutSec) {
  const deadline = Date.now() + timeoutSec * 1000;
  let last = null;
  while (Date.now() < deadline) {
    const r = await rpc(port, 'GetTask', { taskId }, 'poll');
    last = r.result ?? r;
    if (['completed', 'failed', 'canceled'].includes(last?.status)) return last;
    await wait(2000);
  }
  throw new Error(`timeout waiting ${taskId}: last=${last?.status}`);
}
function findPartId(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (typeof obj.part_id === 'string') return obj.part_id;
  for (const v of Object.values(obj)) { const r = findPartId(v); if (r) return r; }
  return null;
}

// ---- run one project -----------------------------------------------------
async function runProject(cfg) {
  const rec = { id: cfg.id, provider: cfg.provider, port: cfg.port, dataReady: false, verdict: 'not-run', notes: [] };
  const localPath = dataOverride[cfg.id] ?? join(LOCAL_WORK, cfg.dataRel);
  const remotePath = `${REMOTE_BASE}/${cfg.dataRel.split('/').slice(1).join('/')}`;
  rec.dataPath = { local: localPath, remote: remotePath };
  rec.dataDesc = cfg.dataDesc;

  // 1. data presence
  const exists = await access(localPath).then(() => true).catch(() => false);
  if (!exists) {
    rec.verdict = 'data-not-ready';
    rec.notes.push(`数据未就位：请将「${cfg.dataDesc}」放到本机 ${localPath}（远端对应 ${remotePath}）后重跑。`);
    log(`project ${cfg.id}: 数据未就位 -> ${localPath}`);
    return rec;
  }
  rec.dataReady = true;

  // 2. optional fixture / validation step
  if (cfg.ensureFixtures) {
    try { const f = await cfg.ensureFixtures(join(AI4S, cfg.dir)); rec.notes.push(`fixtures: ${f.note}`); }
    catch (e) { rec.verdict = 'fail'; rec.error = e.message; return rec; }
  }
  if (cfg.validate) {
    const v = await cfg.validate(localPath);
    rec.notes.push(`结构校验: ${v.reason}`);
    if (!v.ok) { rec.verdict = 'fail'; rec.error = v.reason; return rec; }
  }

  // 3. start serve
  const args = cfg.serveArgs(cfg.id === '03' ? localPath : undefined);
  const cwd = join(AI4S, cfg.dir);
  const pyEnv = { ...process.env, PYTHONPATH: ai4sRoot };
  const proc = spawn('python', args, { cwd, env: pyEnv, stdio: 'ignore' });
  rec.serveCmd = `python ${args.join(' ')}  (cwd=${cwd})`;
  try {
    let ok = false;
    for (let i = 0; i < 30; i++) {
      try { await getCard(cfg.port); ok = true; break; } catch { await wait(1000); }
    }
    if (!ok) throw new Error(`serve ${cfg.id} 未在 ${cfg.port} 起来`);
    rec.card = await getCard(cfg.port);

    // 4. positive task
    const msgId = `rerun-${cfg.id}-${randomBytes(4).toString('hex')}`;
    const taskPayload = cfg.task(localPath);
    let send = await rpc(cfg.port, 'SendMessage', { messageId: msgId, text: JSON.stringify(taskPayload) }, msgId);
    let task = send.result;
    if (['working', 'submitted'].includes(task.status)) task = await waitTerminal(cfg.port, task.taskId, cfg.pollMs);
    rec.terminalStatus = task.status;
    const text = task?.message?.parts?.[0]?.text ?? '';
    rec.resultJsonPath = join(evidence, `${cfg.id}-result.json`);
    await writeFile(rec.resultJsonPath, JSON.stringify({ taskPayload, task, text }, null, 2), 'utf8');

    // 5. two-step for 08
    if (cfg.twoStepOptimize && task.status === 'completed') {
      let parsed = null;
      try { parsed = JSON.parse(text); } catch {}
      const partId = findPartId(parsed);
      rec.notes.push(`model 返回 part_id=${partId ?? '(none)'}`);
      if (partId) {
        const opt = await rpc(cfg.port, 'SendMessage',
          { messageId: `opt-${cfg.id}-${randomBytes(3).toString('hex')}`,
            text: JSON.stringify({ action: 'optimize', part_id: partId }) }, 'opt');
        let ot = opt.result;
        if (['working', 'submitted'].includes(ot.status)) ot = await waitTerminal(cfg.port, ot.taskId, cfg.pollMs);
        rec.optimizeStatus = ot.status;
        await writeFile(join(evidence, `${cfg.id}-optimize.json`),
          JSON.stringify({ task: ot, text: ot?.message?.parts?.[0]?.text ?? '' }, null, 2), 'utf8');
      }
    }

    rec.verdict = task.status === cfg.expect ? 'pass' : `unexpected-status:${task.status}`;
  } catch (e) {
    rec.verdict = 'fail';
    rec.error = e.message;
  } finally {
    try { proc.kill(); } catch {}
    await wait(500);
  }
  log(`project ${cfg.id} -> ${rec.verdict} (status=${rec.terminalStatus ?? '-'})`);
  return rec;
}

// ---- main ----------------------------------------------------------------
const selected = projectSel === 'all' ? Object.keys(PROJECTS) : projectSel.split(',').map((s) => s.trim());
await mkdir(evidence, { recursive: true });
const report = {
  stage: 'A5 ai4s-data-rerun',
  generatedAt: new Date().toISOString(),
  localWork: LOCAL_WORK, remoteBase: REMOTE_BASE,
  selected, projects: {}
};
for (const id of selected) {
  const cfg = PROJECTS[id];
  if (!cfg) { report.projects[id] = { verdict: 'unknown-project', valid: Object.keys(PROJECTS) }; continue; }
  report.projects[id] = await runProject(cfg);
}
await writeFile(join(evidence, 'rerun-report.json'), JSON.stringify(report, null, 2), 'utf8');
console.log('\n==== AI4S DATA RERUN SUMMARY ====');
for (const [id, r] of Object.entries(report.projects)) {
  console.log(`  ${id}: ${r.verdict}${r.terminalStatus ? ` (${r.terminalStatus})` : ''}`);
}
console.log('evidence:', evidence);
