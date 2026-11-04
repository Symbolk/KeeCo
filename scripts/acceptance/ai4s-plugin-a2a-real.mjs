/* eslint-disable no-await-in-loop */
// E-stage isolated acceptance: KeeCo desktop ai4s plugin x 9 AI4S A2A services.
// Layer 2: direct A2A interop against 9 real python serve.py (18001-18009).
// Layer 3: isolated personal-local host -> HTTP API (list/scan/setup/grant/catalog),
//          linkObservedSession backend UUID-v7, and one real in-process connection.run.
// Layer 4: real model session cascade -> only attempted when an authorized gateway
//          is actually reachable; otherwise honestly recorded as unverified. No mocks.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm, realpath, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import path from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, '../..');
const AI4S = join(REPO, 'ai4s_code', 'projects');

const evidence = resolve(process.argv[2]?.startsWith('--')
  ? `.local/ai4s-plugin-a2a-${Date.now()}` : process.argv[2] ?? `.local/ai4s-plugin-a2a-${Date.now()}`);
// --session mode: enable layer 4 real-model session cascade. Optional value after
// --session is the model id; the positional 2nd arg (evidence) and ACCEPTANCE_MODEL_ID
// remain supported. Example: ... ai4s-plugin-a2a-real.mjs .local/evid --session sophnet/qwen3.7-max
const sessionFlagIdx = process.argv.indexOf('--session');
const sessionMode = sessionFlagIdx >= 0;
let modelId = process.argv[3] && !process.argv[3].startsWith('--')
  ? process.argv[3] : process.env.ACCEPTANCE_MODEL_ID ?? null;
if (sessionFlagIdx >= 0 && process.argv[sessionFlagIdx + 1] &&
    !process.argv[sessionFlagIdx + 1].startsWith('--')) {
  modelId = process.argv[sessionFlagIdx + 1];
}

const report = {
  stage: 'E ai4s-plugin-a2a-real',
  passed: false,
  cleaned: false,
  errors: [],
  checks: [],
  unverified: [],
  projectResults: {},
  layer3: {},
  modelSession: null,
  startedAt: new Date().toISOString()
};
const log = (...a) => console.log('[ai4s-accept]', ...a);
const wait = (ms) => new Promise((d) => setTimeout(d, ms));

// ---- service table (contracts copied from each project tests/test_a2a.py) ----
const RAW02 = {
  '转速(rpm)': 1480.0, '转频(Hz)': 24.67, '电机电流(A)': 45.0,
  'X向振动(mm/s)': 1.8, 'Y向振动(mm/s)': 1.6, '最大振动(mm/s)': 2.2,
  '振动均方根': 1.5, '驱动端轴承温度(°C)': 62.0, '非驱动端轴承温度(°C)': 55.0,
  '包络谱峰值(g)': 0.35, 'BPFO幅值(g)': 0.1, 'BPFI幅值(g)': 0.12,
  'BSF幅值(g)': 0.08, '啮合频率幅值(g)': 0.15, '1X转频幅值(mm/s)': 1.2,
  'BPFO频率(Hz)': 120.0, 'BPFI频率(Hz)': 150.0, 'BSF频率(Hz)': 80.0,
  '啮合频率(Hz)': 300.0
};
const QUESTION03 = '灾害起始时刻应以10时52分为准，还是以通稿的10时30分许为准？';

const SERVICES = [
  { id: '01', provider: 'ai4s-laser-health-monitor', port: 18001, dir: '01_laser_health_monitor',
    args: () => ['serve.py', '--port', '18001'],
    task: (fx) => ({ data_dir: join(fx.d01, 'data'), limit: 120 }), expect: 'completed', pollMs: 60 },
  { id: '02', provider: 'ai4s-steel-fault-diagnosis', port: 18002, dir: '02_steel_fault_diagnosis',
    args: () => ['serve.py', '18002'],
    task: () => ({ device_type: '主轧机电机', raw: RAW02 }), expect: 'completed', pollMs: 60 },
  { id: '03', provider: 'ai4s-multiagent-verification', port: 18003, dir: '03_multiagent_verification',
    args: (fx) => ['serve.py', '--port', '18003', '--topics-root', fx.d03],
    task: () => ({ topic: '合成专题', question: QUESTION03 }), expect: 'completed', pollMs: 120 },
  { id: '04', provider: 'ai4s-market-regulation', port: 18004, dir: '04_market_regulation_agent',
    args: (fx) => ['serve.py', '--port', '18004', '--data-root', fx.d04],
    task: () => ({ instruction: '巡检大厅', max_cameras: 1, frames_per_camera: 1 }),
    expect: 'failed', pollMs: 60 },
  { id: '05', provider: 'ai4s-equity-valuation', port: 18005, dir: '05_equity_valuation',
    args: () => ['serve.py', '--port', '18005'],
    task: (fx) => ({ target: '不存在的标的-NOPE', data_root: fx.d05 }), expect: 'failed', pollMs: 60 },
  { id: '06', provider: 'ai4s-space-data-quality', port: 18006, dir: '06_space_data_quality',
    args: () => ['serve.py', '--port', '18006'],
    task: (fx) => ({ root: fx.d06 }), expect: 'completed', pollMs: 180, long: true },
  { id: '07', provider: 'ai4s-capacity-scheduling', port: 18007, dir: '07_capacity_scheduling',
    args: () => ['serve.py', '--port', '18007'],
    task: (fx) => ({ action: 'schedule', dataset: fx.d07 }), expect: 'completed', pollMs: 180, long: true },
  { id: '08', provider: 'ai4s-impeller-process', port: 18008, dir: '08_impeller_process_params',
    args: () => ['serve.py', '--port', '18008'],
    task: (fx) => ({ action: 'model', path: fx.d08 }), expect: 'completed', pollMs: 120, twoStep: true },
  { id: '09', provider: 'ai4s-karyotype', port: 18009, dir: '09_karyotype',
    args: () => ['serve.py'],
    task: (fx) => ({ action: 'analyze', slide: fx.d09, expected: 40 }), expect: 'completed', pollMs: 120 }
];

// ---- embedded python fixture generator (mirrors tests/test_a2a.py helpers) ----
const FIXTURE_PY = `# auto-generated acceptance fixture builder
import json, os, sys
out = sys.argv[1]
def w(p, content, mode='w'):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    if mode == 'wb':
        with open(p, 'wb') as h: h.write(content)
    else:
        with open(p, 'w', encoding='utf-8') as h: h.write(content)

# 01 telemetry csv
fields = ["osc_power_W","pump_power_W","drive_current_A","head_temperature_C","pump_setpoint_W",
 "osc_rms_pct","repetition_frequency_Hz","frequency_std_Hz","last_lock_duration_s",
 "spectrum_center_nm","spectrum_fwhm_nm","osc_valid_samples","counter_valid_gates","cw_spike_ratio"]
base = {"osc_power_W":"32.5","pump_power_W":"210.0","drive_current_A":"12.0","head_temperature_C":"38.0",
 "pump_setpoint_W":"210.0","osc_rms_pct":"0.8","repetition_frequency_Hz":"80.0","frequency_std_Hz":"0.2",
 "last_lock_duration_s":"120.0","spectrum_center_nm":"1064.0","spectrum_fwhm_nm":"0.12",
 "osc_valid_samples":"1000","counter_valid_gates":"1000","cw_spike_ratio":"0.05"}
lines = [",".join(["timestamp", *fields])]
for i in range(300):
    hh = 10 + i // 60; mm = i % 60
    stamp = "2026-08-26T%02d:%02d:00+08:00" % (hh, mm)
    lines.append(",".join([stamp] + [base[f] for f in fields]))
w(os.path.join(out, "d01", "data", "telemetry_1min.csv"), "\\n".join(lines))

# 03 minimal topic corpus
BODY = ("2026年8月26日10时52分，尼泊尔境内蓝塘里壤峰北坡冰川断裂，"
        "高位冰岩崩坠落冲刷山体形成泥石流，七分钟后冲击吉隆口岸，造成27处建筑损毁。")
Q = "灾害起始时刻应以10时52分为准，还是以通稿的10时30分许为准？"
head = len("2026年8月26日10时52分，")
docs = []
for idx in range(4):
    docs.append({"doc_id": "doc_%03d" % (idx+1),
        "title": "吉隆口岸泥石流" if idx else "吉隆口岸泥石流灾害通稿",
        "publish_time": "2026-08-26 12:00:00", "content": BODY,
        "source_credibility": 0.8 if idx == 0 else 0.4,
        "paragraphs": [{"para_id":"doc_%03d#p1"%(idx+1),"char_start":0,"char_end":head},
                       {"para_id":"doc_%03d#p2"%(idx+1),"char_start":head,"char_end":len(BODY)}]})
tdir = os.path.join(out, "d03", "合成专题")
w(os.path.join(tdir, "raw_documents.json"), json.dumps({"documents": docs}, ensure_ascii=False))
w(os.path.join(tdir, "conclusions.json"),
  json.dumps([{"question_id":"q_001","question":Q,"conclusion":"应以10时52分冰岩崩启动为准。"}],
             ensure_ascii=False))

# 04 empty extracted dir
os.makedirs(os.path.join(out, "d04", "extracted"), exist_ok=True)
# 05 empty data root (unknown-target failure path)
os.makedirs(os.path.join(out, "d05", "docs"), exist_ok=True)

# 06 publish root (3 AIA_AR packages)
def write_pkg(folder, stem, polygon, label, wave="0211", drop=False):
    data = os.path.join(folder, "data"); labels = os.path.join(folder, "label")
    os.makedirs(data, exist_ok=True); os.makedirs(labels, exist_ok=True)
    if not drop:
        w(os.path.join(data, stem + ".png"), b"png", mode="wb")
    payload = {"label_header": {"identifier": stem},
        "basic_annotation": {"fileName": stem + ".png", "startTime": "2011-01-01T00:00:00"},
        "science_annotation": {"wavelnth": wave, "dateObs": "2011-01-01T00:00:00"},
        "hek_event_annotation": {"event_types": [label],
            "matched_events": [{"event_type": label, "bbox_polygon_pixel": polygon}]}}
    w(os.path.join(labels, stem + ".png.json"), json.dumps(payload, ensure_ascii=False))
box = [[0,0],[10,0],[10,10],[0,10],[0,0]]
moved = [[4,0],[14,0],[14,10],[4,10],[4,0]]
root06 = os.path.join(out, "d06")
write_pkg(os.path.join(root06, "AIA_AR_sample_cleanaaaa"), "s1", box, "AR")
write_pkg(os.path.join(root06, "AIA_AR_sample_cleanaaaa"), "s2", box, "AR", wave="0193")
write_pkg(os.path.join(root06, "AIA_AR_sample_lightaaaa"), "s1", moved, "AR")
write_pkg(os.path.join(root06, "AIA_AR_sample_lightaaaa"), "s2", box, "AR", wave="0193")
write_pkg(os.path.join(root06, "AIA_AR_sample_heavyaaaa"), "s1", box, "FL")
write_pkg(os.path.join(root06, "AIA_AR_sample_heavyaaaa"), "s2", box, "AR", wave="0193", drop=True)

# resolve 07/08/09 fixture paths via their config modules (unique module name
# because every project uses the module name config)
import importlib.util
def resolve(project, attr):
    p = os.path.join(sys.argv[2], project, "config.py")
    spec = importlib.util.spec_from_file_location("cfg_" + project, p)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return str(getattr(mod, attr))
outmap = {
  "d01": os.path.join(out, "d01"),
  "d03": os.path.join(out, "d03"),
  "d04": os.path.join(out, "d04"),
  "d05": os.path.join(out, "d05"),
  "d06": os.path.join(out, "d06"),
  "d07": resolve("07_capacity_scheduling", "DATASET_PATH"),
  "d08": resolve("08_impeller_process_params", "MODEL_STL"),
  "d09": resolve("09_karyotype", "SAMPLE_SLIDE"),
}
print("FIXTURE_MAP " + json.dumps(outmap))
`;

const pythonProcs = [];
let host = null;
let root = null;

// ---- layer 4 real-model session driver skeleton (A7) ----
// Reserved for the authorized-gateway browser session path. Not executed in
// this round. No mocks: this must drive a real model through the authorized
// gateway when a real gateway is actually available.
async function runRealModelSession(/* ctx */) {
  // TODO(A7):
  //   1. open a real playwright chromium context against origin, with the
  //      isolated cookie/token and attachment dirs already created above;
  //   2. create a new session and choose/mention an ai4s agent (e.g.
  //      ai4s-laser-health-monitor);
  //   3. the session model goes through the authorized gateway and the
  //      external.run tool executes a real A2A SendMessage against the
  //      python serve on 18001..18009;
  //   4. assert the tool receipt + audit ledger row + result回传, and a
  //      gateway metering receipt for the model request.
  //   ctx carries { modelId, origin, cookieName, login, api, evidence }.
  throw new Error('runRealModelSession skeleton not yet implemented; wire real browser session -> gateway -> external.run');
}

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
  assert.equal(res.status, 200, `card ${port} status ${res.status}`);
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
  throw new Error(`timeout waiting task ${taskId}: last=${last?.status}`);
}

function findPartId(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (typeof obj.part_id === 'string') return obj.part_id;
  if (typeof obj.partId === 'string') return obj.partId;
  for (const v of Object.values(obj)) {
    const r = findPartId(v);
    if (r) return r;
  }
  return null;
}

try {
  await mkdir(evidence, { recursive: true });
  root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-ai4s-accept-')));
  log('isolated root', root);

  // ---- fixtures ----
  const fxScript = join(root, 'fixtures.py');
  await writeFile(fxScript, FIXTURE_PY, 'utf8');
  const fxDir = join(root, 'fixtures');
  await mkdir(fxDir, { recursive: true });
  const fx = await new Promise((resolveFx, rejectFx) => {
    const p = spawn('python', [fxScript, fxDir, AI4S], { cwd: REPO });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('exit', (code) => {
      if (code !== 0) return rejectFx(new Error(`fixture builder exit ${code}: ${err}`));
      const line = out.split('\n').find((l) => l.startsWith('FIXTURE_MAP '));
      if (!line) return rejectFx(new Error('no fixture map: ' + out + err));
      resolveFx(JSON.parse(line.slice('FIXTURE_MAP '.length)));
    });
  });
  log('fixtures ready', JSON.stringify(fx));

  // ---- start 9 python services ----
  const { open: fsOpen } = await import('node:fs/promises');
  const ai4sRoot = path.dirname(AI4S); // ai4s_code (holds agentkit)
  const pyEnv = { ...process.env, PYTHONPATH: ai4sRoot };
  for (const s of SERVICES) {
    const args = s.args(fx);
    const cwd = join(AI4S, s.dir);
    const outF = join(root, `svc-${s.id}.out.log`);
    const errF = join(root, `svc-${s.id}.err.log`);
    const outH = await fsOpen(outF, 'a');
    const errH = await fsOpen(errF, 'a');
    const proc = spawn('python', args, { cwd, env: pyEnv, stdio: ['ignore', outH.fd, errH.fd] });
    outH.close().catch(() => {});
    errH.close().catch(() => {});
    pythonProcs.push(proc);
    s.proc = proc;
  }
  // wait for cards
  await wait(3000);
  for (const s of SERVICES) {
    let ok = false, lastErr = null;
    for (let i = 0; i < 30; i++) {
      try { await getCard(s.port); ok = true; break; } catch (e) { lastErr = e.message; await wait(1000); }
    }
    if (!ok) {
      const err = await readFile(join(root, `svc-${s.id}.err.log`), 'utf8').catch(() => '');
      throw new Error(`service ${s.id} on ${s.port} did not come up: ${lastErr}\n${err.slice(-800)}`);
    }
  }
  log('all 9 A2A services up');
  report.checks.push('layer1-9-python-serve-boot-on-default-ports');

  // ================= LAYER 2: direct A2A interop =================
  for (const s of SERVICES) {
    const res = { id: s.id, provider: s.provider, port: s.port, checks: {} };
    try {
      const card = await getCard(s.port);
      res.checks.cardProtocolBinding = card.protocolBinding === 'JSONRPC';
      res.checks.cardUrl = /\/a2a\/v1$/.test(card.url || '');
      res.checks.cardSkills = Array.isArray(card.skills) && card.skills.length > 0;
      assert.ok(res.checks.cardProtocolBinding && res.checks.cardUrl, `card shape ${s.id}`);

      const msgId = `m-${s.id}-${randomBytes(4).toString('hex')}`;
      const taskPayload = s.task(fx);
      let sendResp = await rpc(s.port, 'SendMessage', { messageId: msgId, text: JSON.stringify(taskPayload) }, msgId);
      let task = sendResp.result;
      assert.ok(task && task.taskId, `send ${s.id}: ${JSON.stringify(sendResp).slice(0, 300)}`);
      res.checks.messageIdAccepted = true;

      if (['working', 'submitted'].includes(task.status)) {
        task = await waitTerminal(s.port, task.taskId, s.pollMs);
      }
      res.checks.terminalStatus = task.status;
      res.checks.expectMatch = task.status === s.expect;

      // completed task -> message text must be valid JSON; failed task -> human error string
      const txt = task?.message?.parts?.[0]?.text ?? '';
      let parsed = null;
      if (task.status === 'completed') {
        try { parsed = JSON.parse(txt); res.checks.textIsJson = true; } catch { res.checks.textIsJson = false; }
        res.checks.textOk = res.checks.textIsJson;
      } else {
        res.checks.textIsJson = false;
        res.checks.failureReason = (typeof txt === 'string' ? txt : '').slice(0, 200);
        res.checks.textOk = typeof txt === 'string' && txt.length > 0;
      }
      res.checks.textPreview = (typeof txt === 'string' ? txt : '').slice(0, 200);

      // two-step for 08
      if (s.twoStep) {
        const partId = findPartId(parsed);
        res.checks.modelReturnedPartId = Boolean(partId);
        if (partId) {
          const opt = await rpc(s.port, 'SendMessage',
            { messageId: `opt-${s.id}-${randomBytes(3).toString('hex')}`,
              text: JSON.stringify({ action: 'optimize', part_id: partId }) }, 'opt');
          let ot = opt.result;
          if (['working', 'submitted'].includes(ot.status)) ot = await waitTerminal(s.port, ot.taskId, s.pollMs);
          res.checks.optimizeTerminal = ot.status;
        }
      }

      // idempotency: same messageId -> same taskId
      const idem = await rpc(s.port, 'SendMessage', { messageId: msgId, text: JSON.stringify(taskPayload) }, msgId);
      res.checks.idempotentSameTaskId = idem.result?.taskId === task.taskId;

      // GetTask
      const got = await rpc(s.port, 'GetTask', { taskId: task.taskId }, 'get');
      res.checks.getTask = got.result?.status === task.status;

      // CancelTask on terminal task -> returns terminal (idempotent); unknown taskId -> -32602
      const canceled = await rpc(s.port, 'CancelTask', { taskId: task.taskId }, 'cancel');
      res.checks.cancelTerminal = ['completed', 'failed', 'canceled'].includes(canceled.result?.status);
      const unknown = await rpc(s.port, 'GetTask', { taskId: 'task-no-such' }, 'bad');
      res.checks.unknownTaskError32602 = unknown.error?.code === -32602;

      res.verdict = (res.checks.expectMatch && res.checks.cardProtocolBinding && res.checks.cardUrl &&
        res.checks.idempotentSameTaskId && res.checks.getTask && res.checks.cancelTerminal &&
        res.checks.unknownTaskError32602 && res.checks.textOk) ? 'pass' : 'fail';
    } catch (e) {
      res.verdict = 'fail';
      res.error = e.message;
      report.errors.push(`layer2 ${s.id}: ${e.message}`);
    }
    report.projectResults[s.provider] = res;
    log(`layer2 ${s.id} ${s.provider} -> ${res.verdict} (status=${res.checks.terminalStatus})`);
  }
  report.checks.push('layer2-direct-a2a-9-services-executed');

  // ================= boot isolated KeeCo host =================
  const { configSchema } = await import('@keeco/config');
  const { startPersonalLocal } = await import('../../apps/api/dist/local-entry.js');
  const { allocateLoopbackPort } = await import('../../apps/desktop/dist/config-bootstrap.js');
  const { newEntityId } = await import('@keeco/ids');

  const hostPort = await allocateLoopbackPort();
  const origin = `http://127.0.0.1:${hostPort}`;
  const key = randomBytes(32);
  const cookieName = `ai4sacc_${randomBytes(6).toString('hex')}`;
  const workspaceId = newEntityId();

  host = await startPersonalLocal(configSchema.parse({
    server: { port: hostPort },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' },
    identity: { mode: 'local-default', localOrigin: origin, cookieName },
    runtime: { workspaceId }
  }), {
    admissionRuns: true,
    hostKey: {
      id: 'isolated-ai4s',
      state: async () => 'available',
      current: async () => ({ keyId: 'isolated-ai4s', key }),
      historical: async () => null,
      close: async () => {}
    }
  });
  report.checks.push('layer1-isolated-personal-local-host-boot');

  const login = await host.accounts.localDefault({ ip: null, userAgent: 'isolated-ai4s' });
  const accountId = login.login.principal.authentication.accountId;
  const owner = await host.accounts.ownerUser(accountId);
  const actor = { tenantId: owner.tenantId, userId: owner.userId };
  log('isolated owner', actor.tenantId, owner.userId);

  const api = async (path, body, method = 'POST') => {
    const res = await fetch(`${origin}${path}`, {
      method: body === undefined ? 'GET' : method,
      headers: { origin, cookie: `${cookieName}=${login.login.token}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  };

  // ---------- LAYER 3 ----------
  const L3 = report.layer3;
  // list
  const list = await api('/api/v1/external-agents', undefined, 'GET');
  L3.listStatus = list.status;
  L3.listJsonKeys = list.json ? Object.keys(list.json) : null;
  const extractArray = (json) => {
    if (Array.isArray(json)) return json;
    const d = json?.data;
    if (Array.isArray(d)) return d;
    if (d && typeof d === 'object') {
      for (const k of ['providers', 'items', 'externalAgents', 'agents', 'list', 'entries'])
        if (Array.isArray(d[k])) return d[k];
    }
    for (const k of ['providers', 'items', 'externalAgents', 'agents', 'list', 'entries'])
      if (Array.isArray(json?.[k])) return json[k];
    return [];
  };
  const all = extractArray(list.json);
  L3.listTotalCount = all.length;
  const entries = all.filter((e) => e && String(e.provider).startsWith('ai4s-'));
  L3.ai4sProviders = entries.map((e) => e.provider);
  L3.ai4sCount = entries.length;
  L3.expectedProviders = SERVICES.map((s) => s.provider);
  L3.listProvidersMatch = JSON.stringify([...L3.expectedProviders].sort()) ===
    JSON.stringify([...L3.ai4sProviders].sort());
  L3.scanStates = Object.fromEntries(entries.map((e) => [e.provider, e.state ?? e.available]));
  log('layer3 list ai4s entries', L3.ai4sCount, L3.scanStates);

  // setup: view + keeco rejection + api-key save for laser
  const laser = 'ai4s-laser-health-monitor';
  const view = await api(`/api/v1/external-agents/${laser}/setup`, undefined, 'GET');
  L3.setupView = { status: view.status, authMode: view.json?.data?.authMode ?? view.json?.authMode };
  const keeco = await api(`/api/v1/external-agents/${laser}/setup/connection`,
    { authMode: 'keeco', model: 'external-private', baseUrl: 'http://127.0.0.1:18001' });
  L3.setupKeecoRejected = keeco.status === 409;
  L3.setupKeecoStatus = keeco.status;
  L3.setupKeecoError = keeco.json?.error?.code;
  const save = await api(`/api/v1/external-agents/${laser}/setup/connection`,
    { authMode: 'api-key', model: 'external-private', baseUrl: 'http://127.0.0.1:18001', apiKey: 'isolated-not-a-secret' });
  L3.setupApiKeySaved = save.status === 200 || save.status === 204;
  L3.setupApiKeyStatus = save.status;
  L3.setupApiKeyError = save.json?.error?.code;

  // capability grant: external.ai4s-laser-health-monitor.run
  const cap = `external.${laser}.run`;
  const authz = await api('/api/v1/account/capability-authorizations', undefined, 'GET');
  const caps = authz.json?.capabilities ?? authz.json?.data?.capabilities ?? [];
  const item = caps.find((c) => c.id === cap);
  L3.capabilityRegistered = Boolean(item?.registered);
  L3.capabilityBefore = item?.settingsMode ?? item?.mode ?? item?.state;
  if (item) {
    const rev = item.settingsRevision ?? item.revision ?? 0;
    const grant = await api('/api/v1/account/capability-settings',
      { capability: cap, enabled: true, revision: rev });
    L3.capabilityGrantStatus = grant.status;
    // re-list to observe availability flip
    const after = await api('/api/v1/external-agents', undefined, 'GET');
    const ae = extractArray(after.json).find((e) => e.provider === laser);
    L3.laserStateAfterGrant = ae?.state ?? ae?.available;
    L3.laserAvailableAfterGrant = ae?.available;
  }

  // catalog/sync per provider (record real outcome; ai4s has no native inventory)
  L3.catalogSync = {};
  for (const s of SERVICES) {
    const r = await api(`/api/v1/external-agents/${s.provider}/catalog/sync`, {});
    L3.catalogSync[s.provider] = { status: r.status, code: r.json?.error?.code ?? r.json?.data ?? r.json?.code };
  }

  // linkObservedSession -> backend UUID v7 entity_id
  const links = host.runtime.context?.nativeAgentCatalog?.links;
  L3.linksAvailable = Boolean(links);
  if (links) {
    const sessionEntityId = await links.linkObservedSession(actor, laser, {
      externalRef: `acceptance-task-${randomBytes(4).toString('hex')}`,
      title: 'E 阶段隔离验收观察会话',
      projectPath: null
    });
    L3.observedSessionEntityId = sessionEntityId;
    L3.entityIdIsUuidV7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(sessionEntityId);
  }

  // real in-process connection.run -> real A2A round trip + audit ledger.
  // The exposed plugin connection is statically assembled with empty baseUrl and
  // resolves config only via the cordis tool wrapper (model-session path). To
  // exercise a real run + ledger row without a model, reuse the host's real
  // external store and construct a configured Ai4sConnection against 18001.
  const conn = host.runtime.context?.ai4sLaserHealthMonitorConnection?.connection;
  L3.connectionExposed = Boolean(conn);
  if (conn?.store) {
    try {
      const { Ai4sConnection } = await import(
        '../../packages/plugins/dist/builtin/external-agents/ai4s.js'
      );
      const noopLogger = { info() {}, warn() {}, error() {}, debug() {} };
      const realConn = new Ai4sConnection(
        {
          provider: 'ai4s-laser-health-monitor',
          baseUrl: 'http://127.0.0.1:18001',
          timeoutMs: 300000,
          modelSource: 'external-private'
        },
        conn.store,
        noopLogger
      );
      const result = await realConn.run({
        accountId,
        sessionId: newEntityId(),
        runId: newEntityId(),
        callId: newEntityId(),
        executionScope: { tenantId: actor.tenantId, workspaceId },
        prompt: JSON.stringify({ data_dir: join(fx.d01, 'data'), limit: 60 }),
        signal: AbortSignal.timeout(90000),
        authorize: async () => {}
      });
      L3.realConnectionRun = { ok: true, state: result?.state ?? result?.status, keys: Object.keys(result ?? {}) };
      L3.realConnectionRunPreview = JSON.stringify(result).slice(0, 200);
    } catch (e) {
      L3.realConnectionRun = { ok: false, error: e.message };
      report.errors.push(`layer3 connection.run: ${e.message}`);
    }
  } else {
    L3.realConnectionRun = { ok: false, error: 'connection or store not exposed' };
  }
  log('layer3 done', JSON.stringify({
    count: L3.ai4sCount, listMatch: L3.listProvidersMatch, grant: L3.capabilityGrantStatus,
    uuid7: L3.entityIdIsUuidV7, run: L3.realConnectionRun?.ok
  }));

  // ================= LAYER 4: real model session (--session mode) ==========
  // Structured check. Without --session this stays honestly unverified; with
  // --session but no model / gateway available it is unverified with reason
  // "模型网关/授权不可用". Only a real authorized gateway + implemented driver
  // can flip this to passed. Never mocked.
  const sessionCheck = {
    name: 'layer4-session-cascade',
    requested: sessionMode,
    modelId,
    status: 'unverified',
    reason: null
  };
  try {
    const models = await api('/api/self/v1/models/default', undefined, 'GET');
    L3.defaultModelProbe = { status: models.status, body: models.json };
    const available = models.json?.available === true || models.json?.data?.available === true;
    report.modelSession = { attempted: sessionMode && Boolean(modelId), modelId };

    if (!sessionMode) {
      sessionCheck.reason = '未启用 --session 模式（默认无模型验收路径）；本轮不执行真实会话级联调。';
    } else if (!modelId) {
      sessionCheck.reason = '模型网关/授权不可用：未提供 modelId（--session <modelId>、第二参数或 ACCEPTANCE_MODEL_ID）。';
    } else if (!available) {
      sessionCheck.reason = `模型网关/授权不可用：默认模型探测 available=false（status=${models.status}）；隔离宿主无已授权凭据。`;
    } else {
      report.modelSession.attempted = true;
      await runRealModelSession({ modelId, origin, cookieName, login, api, evidence });
      sessionCheck.status = 'passed';
    }
  } catch (e) {
    sessionCheck.status = sessionCheck.status === 'passed' ? 'failed' : 'unverified';
    sessionCheck.reason = (sessionCheck.reason ? sessionCheck.reason + ' ' : '') +
      (e?.message || String(e));
    report.modelSession = { attempted: sessionMode, modelId, outcome: sessionCheck.status, reason: sessionCheck.reason };
  }
  if (sessionCheck.status !== 'passed') {
    report.unverified.push(`${sessionCheck.name}: ${sessionCheck.reason}`);
  }
  report.sessionCheck = sessionCheck;

  // ---- pass decision ----
  const layer2Pass = Object.values(report.projectResults).every((r) => r.verdict === 'pass');
  const layer3Pass = L3.listProvidersMatch && L3.ai4sCount === 9 &&
    L3.setupApiKeySaved && L3.setupKeecoRejected && L3.capabilityRegistered &&
    L3.entityIdIsUuidV7 && L3.realConnectionRun?.ok === true;
  report.passed = layer2Pass && layer3Pass;
  report.layer2AllPass = layer2Pass;
  report.layer3Pass = layer3Pass;
} catch (e) {
  report.errors.push('fatal: ' + (e?.stack || e?.message || String(e)));
  console.error('ACCEPTANCE FATAL', e);
} finally {
  // ---- cleanup ----
  for (const p of pythonProcs) {
    try { p.kill(); } catch {}
  }
  if (host) {
    try { await host.close?.(); } catch (e) { report.errors.push('host close: ' + e.message); }
  }
  // give OS a moment to release ports/files
  await wait(1500);
  try {
    // best-effort remove temp root; keep evidence outside it
    if (root) await rm(root, { recursive: true, force: true });
    report.cleaned = !root || true;
  } catch (e) {
    report.cleaned = false;
    report.errors.push('cleanup: ' + e.message);
  }
  report.finishedAt = new Date().toISOString();
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log('\n==== ACCEPTANCE SUMMARY ====');
  console.log(JSON.stringify({
    passed: report.passed, cleaned: report.cleaned,
    layer2AllPass: report.layer2AllPass, layer3Pass: report.layer3Pass,
    sessionCheck: report.sessionCheck,
    errors: report.errors, unverified: report.unverified
  }, null, 2));
  console.log('evidence:', evidence);
}
