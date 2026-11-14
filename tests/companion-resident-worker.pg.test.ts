import { migrationSource } from './helpers/companion-migration-source.js';
import { afterEach, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { newEntityId } from '@keeco/ids';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { isBindingIntact, type ExecutionBinding } from '@keeco/agent-runtime';
import { defaultCompanionSettings } from '@keeco/contracts';
import { accountWorld, accountCookie } from './helpers/account-world.js';
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
it.skipIf(!existsSync(process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'))(
  'migrates a fenced SQLite goal with lost acknowledgement, then continues with source and API offline across worker restart',
  async () => {
    let holdModel = false;
    let heldModel = false;
    const model = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      if (holdModel) {
        heldModel = true;
        while (holdModel && !res.destroyed) await new Promise((done) => setTimeout(done, 25));
        if (res.destroyed) return;
      }
      if (!JSON.parse(Buffer.concat(chunks).toString()).stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: { role: 'assistant', content: '检查完成，等待下一轮。' },
                finish_reason: 'stop'
              }
            ],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }
          })
        );
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        'data: ' +
          JSON.stringify({
            choices: [
              {
                index: 0,
                delta: { role: 'assistant', content: '检查完成，等待下一轮。' },
                finish_reason: null
              }
            ]
          }) +
          '\n\ndata: ' +
          JSON.stringify({
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }
          }) +
          '\n\ndata: [DONE]\n\n'
      );
    });
    await new Promise<void>((done) => model.listen(0, '127.0.0.1', done));
    cleanup.push(async () => {
      model.closeAllConnections();
      await new Promise<void>((done) => model.close(() => done()));
    });
    const world = await accountWorld(cleanup, 'companion_resident', {
      companionWorkerAuthority: 'isolated-companion-resident-worker',
      secrets: { masterKey: randomBytes(32).toString('base64') },
      runtime: { authority: 'isolated-companion-resident-api', leaseTtlMs: 2000 }
    });
    const registration = await world.app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'resident@example.test', password: 'isolated-resident-password-123' }
    });
    expect(registration.statusCode, registration.body).toBe(201);
    const headers = {
      cookie: accountCookie(registration),
      origin: 'http://localhost',
      host: 'localhost'
    };
    const post = (url: string, payload: object = {}) =>
      world.app.inject({ method: 'POST', url, headers, payload });
    const provider = await post('/api/v1/model-providers?scope=own', {
      providerKey: 'resident-fixture',
      name: '验收模型',
      baseUrl: `http://127.0.0.1:${(model.address() as { port: number }).port}/v1`,
      apiKey: 'isolated'
    });
    expect(provider.statusCode, provider.body).toBe(201);
    const selected = await post('/api/v1/models?scope=own', {
      providerId: provider.json().data.id,
      modelId: 'resident-fixture',
      name: '验收模型',
      upstreamModelId: 'fixture',
      protocol: 'openai.chat'
    });
    expect(selected.statusCode, selected.body).toBe(201);
    const settings = defaultCompanionSettings();
    settings.enabled = true;
    settings.continuous = true;
    settings.acceptMigratedGoals = true;
    settings.notifications.channels = ['in-app'];
    settings.model = { mode: 'fixed', modelId: selected.json().data.id };
    const saved = await post('/api/v1/personal-companion/settings', {
      expectedRevision: 0,
      settings
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const ensured = await post('/api/v1/personal-companion');
    expect(ensured.statusCode, ensured.body).toBe(200);
    const sessionId = ensured.json().companion.sessionId;
    const issued = await post('/api/v1/account/device-access');
    expect(issued.statusCode, issued.body).toBe(200);
    const code = JSON.parse(
      Buffer.from(
        issued.json().authorizationCode.slice('keeco-connect:'.length),
        'base64url'
      ).toString()
    ).code;
    const deviceKey = randomBytes(32).toString('base64url');
    const enrolled = await world.app.inject({
      method: 'POST',
      url: '/api/v1/connectors/devices/pairing/consume',
      payload: { code, deviceKey, metadata: { ip: null, userAgent: 'Isolated companion source' } }
    });
    expect(enrolled.statusCode, enrolled.body).toBe(200);
    let loseActivationAck = true;
    let omitHandoffVersion = false;
    let refreshCloudPolicy = true;
    const cloudFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/activate') && refreshCloudPolicy) {
        refreshCloudPolicy = false;
        const changed = await post('/api/v1/personal-companion/settings', {
          expectedRevision: 1,
          settings
        });
        expect(changed.statusCode, changed.body).toBe(200);
      }
      const result = await world.app.inject({
        method: 'POST',
        url: url.pathname,
        headers: Object.fromEntries(new Headers(init?.headers)),
        payload: JSON.parse(String(init?.body))
      });
      if (omitHandoffVersion && url.pathname.endsWith('/prepare') && result.statusCode === 200) {
        const oldReceipt = result.json();
        delete oldReceipt.handoffVersion;
        return Response.json(oldReceipt);
      }
      if (url.pathname.endsWith('/activate') && result.statusCode === 200 && loseActivationAck) {
        loseActivationAck = false;
        throw new Error('simulated_lost_ack');
      }
      return new Response(result.body, {
        status: result.statusCode,
        headers: { 'content-type': 'application/json' }
      });
    };
    const source = await migrationSource(
      join(world.directory, 'source.sqlite'),
      registration.json().accountId,
      cloudFetch,
      deviceKey
    );
    cleanup.push(() => source.db.close());
    await expect(source.service.move(source.actor, source.input)).rejects.toThrow(
      'companion_cloud_worker_offline'
    );
    expect((await source.db.query('SELECT status FROM session_goals')).rows[0]?.status).toBe(
      'active'
    );
    // Isolated route fixture only; the real CLI heartbeat is checked after starting below.
    await world.pool.query('INSERT INTO companion_worker_presence VALUES($1,now())', [
      world.config.companionWorkerAuthority
    ]);
    omitHandoffVersion = true;
    await expect(source.service.move(source.actor, source.input)).rejects.toThrow(
      'companion_worker_receipt_required'
    );
    expect((await source.db.query('SELECT status FROM session_goals')).rows[0]?.status).toBe(
      'active'
    );
    omitHandoffVersion = false;
    // Preparing a transfer cannot take another execution domain or unrelated active work.
    await world.pool.query('UPDATE sessions SET execution_scope=$2 WHERE id=$1', [
      sessionId,
      'unrelated'
    ]);
    await expect(source.service.move(source.actor, source.input)).rejects.toThrow(
      'companion_destination_busy'
    );
    await world.pool.query('UPDATE sessions SET execution_scope=$2 WHERE id=$1', [
      sessionId,
      world.config.runtime.authority
    ]);
    const otherGoal = newEntityId();
    await world.pool.query(
      `INSERT INTO session_goals (id,session_id,tenant_id,objective,status)
      SELECT $1,id,tenant_id,'other work','paused' FROM sessions WHERE id=$2`,
      [otherGoal, sessionId]
    );
    await expect(source.service.move(source.actor, source.input)).rejects.toThrow(
      'companion_destination_busy'
    );
    expect((await source.db.query('SELECT status FROM session_goals')).rows[0]?.status).toBe(
      'active'
    );
    expect(
      (await world.pool.query('SELECT status FROM session_goals WHERE id=$1', [otherGoal])).rows[0]
        ?.status
    ).toBe('paused');
    await world.pool.query("UPDATE session_goals SET status='stopped' WHERE id=$1", [otherGoal]);
    await source.db.query("INSERT INTO session_inputs(session_id,status) VALUES(?,'queued')", [
      source.sessionId
    ]);
    await expect(source.service.move(source.actor, source.input)).rejects.toThrow();
    expect((await source.db.query('SELECT status FROM session_goals')).rows[0]?.status).toBe(
      'active'
    );
    await source.db.query('DELETE FROM session_inputs');
    await source.db.query('UPDATE companion_settings SET revision=2');
    await expect(source.service.move(source.actor, source.input)).rejects.toThrow();
    expect((await source.db.query('SELECT status FROM session_goals')).rows[0]?.status).toBe(
      'active'
    );
    await source.db.query('UPDATE companion_settings SET revision=1');
    await source.db.query("INSERT INTO session_inputs VALUES(?,'attached','context')", [
      source.sessionId
    ]);
    await expect(source.service.move(source.actor, source.input)).rejects.toThrow(
      'simulated_lost_ack'
    );
    expect((await source.db.query('SELECT status FROM session_goals')).rows[0]?.status).toBe(
      'stopped'
    );
    expect((await source.service.list(source.actor))[0]?.state).toBe('sealed');
    await source.service.move(source.actor, source.input);
    expect((await source.service.list(source.actor))[0]?.state).toBe('active');
    expect(
      (await world.pool.query('SELECT id FROM session_goals WHERE id=$1', [source.goalId])).rows
    ).toHaveLength(1);
    const goalId = source.goalId;
    const ownership = () =>
      world.pool.query(
        `SELECT m.worker_authority, m.state, s.execution_scope AS session_owner,
        g.execution_scope AS goal_owner FROM companion_goal_migrations m JOIN sessions s ON s.id=m.session_id
        JOIN session_goals g ON g.id=m.goal_id WHERE m.goal_id=$1`,
        [goalId]
      );
    const workerAuthority = world.config.companionWorkerAuthority;
    const receipt = {
      worker_authority: workerAuthority,
      state: 'active',
      session_owner: workerAuthority,
      goal_owner: workerAuthority
    };
    expect((await ownership()).rows).toEqual([receipt]);
    // A changed deployment cannot silently retarget an accepted receipt.
    await world.pool.query(
      "UPDATE companion_goal_migrations SET worker_authority='another-worker' WHERE goal_id=$1",
      [goalId]
    );
    await expect(source.service.move(source.actor, source.input)).rejects.toThrow(
      'companion_goal_migration_conflict'
    );
    // A pre-upgrade active receipt can be reconciled by its authenticated original source.
    await world.pool.query(
      'UPDATE companion_goal_migrations SET worker_authority=NULL WHERE goal_id=$1',
      [goalId]
    );
    await world.pool.query('UPDATE session_goals SET execution_scope=$2 WHERE id=$1', [
      goalId,
      world.config.runtime.authority
    ]);
    await world.pool.query('UPDATE sessions SET execution_scope=$2 WHERE id=$1', [
      sessionId,
      world.config.runtime.authority
    ]);
    await source.service.move(source.actor, source.input);
    expect((await ownership()).rows).toEqual([receipt]);

    // Context for a later transfer into the same resident session is admitted by its worker domain.
    const paused = await migrationSource(
      join(world.directory, 'paused-source.sqlite'),
      registration.json().accountId,
      cloudFetch,
      deviceKey,
      undefined,
      'paused'
    );
    cleanup.push(() => paused.db.close());
    await paused.service.move(paused.actor, paused.input);
    expect(
      (
        await world.pool.query(
          'SELECT status,execution_scope FROM session_goals WHERE id=$1 AND session_id=$2',
          [paused.goalId, sessionId]
        )
      ).rows
    ).toEqual([{ status: 'paused', execution_scope: workerAuthority }]);
    expect(
      (
        await source.db.query(
          'SELECT worker_authority FROM companion_goal_exports WHERE goal_id=?',
          [goalId]
        )
      ).rows[0]?.worker_authority
    ).toBe(workerAuthority);
    await paused.db.close();
    await source.db.close(); // No source process, database or recovery loop is available below.
    await world.app.close();
    const configPath = join(world.directory, 'worker.json');
    await writeFile(
      configPath,
      JSON.stringify({
        ...world.config,
        artifacts: null,
        runtime: {
          ...world.config.runtime,
          authority: 'isolated-companion-resident-worker',
          workerId: 'isolated-resident-worker'
        }
      }),
      { mode: 0o600 }
    );
    let child: ChildProcess | undefined;
    let output = '';
    const stop = async (signal: NodeJS.Signals) => {
      if (!child || child.exitCode !== null || child.signalCode !== null) return;
      const process = child;
      await new Promise<void>((done, reject) => {
        const timer = setTimeout(() => {
          process.kill('SIGKILL');
          reject(new Error('worker shutdown timeout'));
        }, 15000);
        process.once('exit', () => {
          clearTimeout(timer);
          done();
        });
        process.kill(signal);
      });
    };
    cleanup.push(() => stop('SIGKILL'));
    const start = () => {
      output = '';
      child = spawn(process.execPath, [resolve('tests/fixtures/loopback-worker.mjs'), configPath], {
        cwd: process.cwd(),
        stdio: ['ignore', 'pipe', 'pipe']
      });
      child.stdout!.on('data', (chunk) => {
        output += chunk;
      });
      child.stderr!.on('data', (chunk) => {
        output += chunk;
      });
    };
    const until = async (check: () => Promise<boolean>) => {
      const end = Date.now() + 45000;
      while (Date.now() < end) {
        if (await check()) return;
        const paused = (
          await world.pool.query(
            "SELECT attention FROM session_goals WHERE id=$1 AND status='paused'",
            [goalId]
          )
        ).rows;
        if (paused.length)
          throw new Error(
            output.slice(0, 3000) +
              '\ngoal paused: ' +
              JSON.stringify({
                paused,
                submissions: (
                  await world.pool.query('SELECT status,reason FROM session_submissions')
                ).rows,
                events: (
                  await world.pool.query(
                    "SELECT type,payload FROM session_events WHERE type LIKE 'goal.%' OR type LIKE '%rejected%'"
                  )
                ).rows
              })
          );
        if (child?.exitCode !== null && child?.exitCode !== undefined)
          throw new Error(`worker exited: ${output.slice(-2500)}`);
        await new Promise((done) => setTimeout(done, 100));
      }
      throw new Error(
        `worker did not converge: ${output.slice(0, 6000)}\nGOALS ${JSON.stringify((await world.pool.query('SELECT status,attention FROM session_goals')).rows)}\nRUNS ${JSON.stringify((await world.pool.query('SELECT status,failure FROM agent_runs')).rows)}`
      );
    };
    const successes = async () =>
      Number(
        (
          await world.pool.query(
            "SELECT count(*) AS count FROM agent_runs WHERE session_id=$1 AND status='succeeded'",
            [sessionId]
          )
        ).rows[0].count
      );
    await world.pool.query('UPDATE session_goals SET next_wake=now() WHERE id=$1', [goalId]);
    start();
    await until(async () => (await successes()) === 1);
    expect(
      (
        await world.pool.query(
          'SELECT authority FROM companion_worker_presence WHERE authority=$1',
          [world.config.companionWorkerAuthority]
        )
      ).rows
    ).toHaveLength(1);
    await stop('SIGKILL');
    await world.pool.query('UPDATE session_goals SET next_wake=now() WHERE id=$1', [goalId]);
    holdModel = true;
    start();
    await until(async () => heldModel);
    const inFlight = (
      await world.pool.query<{ id: string; execution_kind: string; binding: ExecutionBinding }>(
        "SELECT id,execution_kind,binding FROM agent_runs WHERE session_id=$1 AND status='running'",
        [sessionId]
      )
    ).rows;
    expect(inFlight).toHaveLength(1);
    const interrupted = inFlight[0]!;
    // This worker has no artifact store or durable harness generation.
    expect(interrupted.execution_kind).toBe('legacy');
    expect(isBindingIntact(interrupted.binding)).toBe(true);
    await stop('SIGKILL');
    holdModel = false;
    start();
    await until(async () => (await successes()) === 2);
    await stop('SIGTERM');
    const recovered = (
      await world.pool.query<{ execution_kind: string; binding: ExecutionBinding; status: string }>(
        'SELECT execution_kind,binding,status FROM agent_runs WHERE id=$1 AND session_id=$2',
        [interrupted.id, sessionId]
      )
    ).rows[0]!;
    expect(recovered.status).toBe('succeeded');
    expect(recovered.execution_kind).toBe(interrupted.execution_kind);
    expect(isBindingIntact(recovered.binding)).toBe(true);
    expect(recovered.binding.closureDigest).toBe(interrupted.binding.closureDigest);
    expect(
      (
        await world.pool.query(
          "SELECT id FROM session_inputs WHERE session_id=$1 AND actor_id='goal-continuation'",
          [sessionId]
        )
      ).rows
    ).toHaveLength(2);
    expect(
      (await world.pool.query('SELECT status FROM session_goals WHERE id=$1', [goalId])).rows[0]
        .status
    ).toBe('active');
  },
  150000
);
