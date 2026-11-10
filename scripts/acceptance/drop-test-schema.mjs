/** Drop only a caller-owned disposable schema, one table transaction at a time. */
export async function dropTestSchema(pool, schema) {
  if (!/^(rnr_|native_api_|ix_tabs_|auth_cutover_)[a-f0-9]{10,12}$/.test(schema))
    throw Error('Not an owned interaction acceptance schema');
  const quote = (value) => '"' + value.replaceAll('"', '""') + '"';
  const tables = await pool.query('SELECT tablename FROM pg_tables WHERE schemaname=$1', [schema]);
  for (const { tablename } of tables.rows)
    await pool.query(`DROP TABLE IF EXISTS ${quote(schema)}.${quote(tablename)} CASCADE`);
  await pool.query(`DROP SCHEMA IF EXISTS ${quote(schema)} CASCADE`);
}
