/** Inspect unknown active slots; release only after checking upstream terminal evidence. */
import { loadConfig } from '@keeco/config';
import { createPool, SqliteDatabase, PgFairScheduler, SqliteFairScheduler } from '@keeco/storage';
const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args[i + 1];
};
const configPath = option('--config'),
  sqlitePath = option('--sqlite');
if (Boolean(configPath) === Boolean(sqlitePath))
  throw new Error('Specify exactly one --config or --sqlite path');
const config = configPath ? await loadConfig(configPath) : undefined;
if (config && !config.database) throw new Error('Database configuration required');
const pool = config?.database
  ? createPool({ ...config.database, maxConnections: 1 }, () => {})
  : undefined;
const database = sqlitePath ? await SqliteDatabase.open(sqlitePath) : undefined;
try {
  const id = option('--confirm-ended');
  if (id) {
    if (!args.includes('--upstream-terminal-verified'))
      throw new Error('Verify upstream termination before releasing an active slot');
    const scheduler = pool ? new PgFairScheduler(pool) : new SqliteFairScheduler(database!);
    await scheduler.release(id);
    console.log(JSON.stringify({ id, released: true }));
  } else {
    const sql =
      'SELECT id,resource,actor,request_id,state FROM resource_dispatch_queue ORDER BY expires,id LIMIT 100';
    console.log(
      JSON.stringify((pool ? await pool.query(sql) : await database!.query(sql)).rows, null, 2)
    );
  }
} finally {
  await pool?.end();
  await database?.close();
}
