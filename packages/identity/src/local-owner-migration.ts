interface OwnerMigrationStatement {
  sql: string;
  params?: (string | number | null)[];
  expectRows?: number;
  script?: boolean;
}
interface OwnerMigrationDatabase {
  query(
    sql: string,
    params?: (string | number | null)[]
  ): Promise<{ rows: Record<string, unknown>[] }>;
  coordinate<T>(key: string, work: () => Promise<T>): Promise<T>;
  migrate(domain: string, version: number, statements: OwnerMigrationStatement[]): Promise<void>;
}

export interface LocalOwnerTableMigration {
  /** Table and column identifiers are declarations supplied by the trusted domain owner. */
  readonly table: string;
  readonly legacyColumn: string;
  readonly ownerColumn: string;
  /** Reviewed leaf tables whose CASCADE rows must survive the parent rebuild. */
  readonly preserveChildren?: readonly string[];
}

interface MigrationEvidence {
  readonly statements: OwnerMigrationStatement[];
  readonly tables: readonly LocalOwnerTableMigration[];
}

const identifier = (value: string) => {
  if (!/^[a-z][a-z0-9_]*$/.test(value)) throw new Error('local_owner_migration_identifier_invalid');
  return `"${value}"`;
};

// Change SQL identifiers, never quoted defaults, CHECK values or comments.
// Domain declarations deliberately exclude triggers and remotely owned keys.
function rewriteOwnershipSql(sql: string, columns: ReadonlyMap<string, string>): string {
  const tokens =
    sql.match(
      /'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\/|[a-zA-Z_][a-zA-Z0-9_]*|\s+|./g
    ) ?? [];
  let previous = '';
  let ownerReference = false;
  return tokens
    .map((token) => {
      if (/^\s|^'|^--|^\/\*/.test(token)) return token;
      const name = /^["`[]/.test(token) ? token.slice(1, -1) : token;
      let changed = columns.get(name) ?? name;
      if (previous.toUpperCase() === 'REFERENCES') {
        ownerReference = name === 'identity_accounts';
        if (ownerReference) changed = 'host_owners';
      } else if (ownerReference && name === 'id') changed = 'owner_id';
      if (token === ')') ownerReference = false;
      previous = name;
      if (changed === name) return token;
      return identifier(changed);
    })
    .join('');
}

/**
 * Domain-owned, recoverable SQLite key migration. The driver takes a verified
 * pre-migration backup. The immutable receipt retains the exact statements so
 * reopening rechecks their checksum, not a newly introspected schema.
 *
 * Never apply to remote account references, historical identity or audit rows.
 * Domains must migrate related composite foreign keys in the same group.
 */
export async function migrateLocalOwnerTables(
  db: OwnerMigrationDatabase,
  domain: string,
  tables: readonly LocalOwnerTableMigration[]
): Promise<void> {
  identifier(domain);
  await db.coordinate(`local-owner-migration:${domain}`, async () => {
    const receipt = (
      await db.query(
        'SELECT owner_id,evidence,completed_at FROM host_owner_migration_receipts WHERE domain=?',
        [domain]
      )
    ).rows[0];
    const finish = (ownerId: string, evidence: string, now: string): OwnerMigrationStatement => ({
      sql: 'INSERT INTO host_owner_migration_receipts(domain,owner_id,evidence,completed_at) VALUES(?,?,?,?)',
      params: [domain, ownerId, evidence, now]
    });
    if (receipt) {
      const evidence = JSON.parse(String(receipt.evidence)) as MigrationEvidence;
      if (JSON.stringify(evidence.tables) !== JSON.stringify(tables))
        throw new Error('local_owner_migration_declaration_changed');
      await db.migrate(`local-owner-${domain}`, 1, [
        ...evidence.statements,
        finish(String(receipt.owner_id), String(receipt.evidence), String(receipt.completed_at))
      ]);
      return;
    }
    const owner = (await db.query('SELECT owner_id FROM host_owners WHERE singleton=1')).rows[0];
    if (!owner) throw new Error('local_owner_migration_owner_required');
    const ownerId = String(owner.owner_id);
    const declarations = tables.map((table) => {
      identifier(table.table);
      identifier(table.legacyColumn);
      identifier(table.ownerColumn);
      return table;
    });
    if (
      !declarations.length ||
      new Set(declarations.map((entry) => entry.table)).size !== declarations.length
    )
      throw new Error('local_owner_migration_declaration_invalid');
    const columnNames = new Map<string, string>();
    for (const entry of declarations) {
      if (
        columnNames.has(entry.legacyColumn) &&
        columnNames.get(entry.legacyColumn) !== entry.ownerColumn
      )
        throw new Error('local_owner_migration_column_ambiguous');
      columnNames.set(entry.legacyColumn, entry.ownerColumn);
    }
    const renameColumns = (sql: string) => rewriteOwnershipSql(sql, columnNames);
    const statements: OwnerMigrationStatement[] = [
      { sql: 'SELECT * FROM pragma_foreign_key_check', expectRows: 0 },
      { sql: 'PRAGMA defer_foreign_keys=ON' }
    ];
    const indexesAndTriggers: OwnerMigrationStatement[] = [];
    // Triggers on other tables that mention this one block ALTER RENAME after
    // the old table is dropped. Park them and restore the original SQL. A body
    // that names the legacy column still needs a reviewed rewrite.
    const parkedTriggers: OwnerMigrationStatement[] = [];
    const parkedTriggerNames = new Set<string>();
    for (const entry of declarations) {
      const table = identifier(entry.table);
      const temporary = identifier(`host_owner_next_${entry.table}`);
      const legacyColumn = identifier(entry.legacyColumn);
      const schema = (
        await db.query("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", [entry.table])
      ).rows[0]?.sql;
      if (typeof schema !== 'string')
        throw new Error(`local_owner_migration_table_missing:${entry.table}`);
      const columns = (await db.query(`PRAGMA table_info(${table})`)).rows.map((row) =>
        String(row.name)
      );
      if (!columns.includes(entry.legacyColumn) || columns.includes(entry.ownerColumn))
        throw new Error(`local_owner_migration_column_invalid:${entry.table}`);
      for (const fk of (await db.query(`PRAGMA foreign_key_list(${table})`)).rows) {
        if (fk.table === 'identity_accounts' && (fk.from !== entry.legacyColumn || fk.to !== 'id'))
          throw new Error(`local_owner_migration_other_account_reference:${entry.table}`);
      }
      // Deferred constraints do not stop CASCADE. Only explicitly reviewed leaf
      // tables may be snapshotted and restored in the same migration transaction.
      const allTables = (
        await db.query(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        )
      ).rows;
      const children = new Set(entry.preserveChildren ?? []);
      const restoredChildren: OwnerMigrationStatement[] = [];
      for (const child of children) {
        identifier(child);
        if (declarations.some((item) => item.table === child))
          throw new Error(`local_owner_migration_child_also_rebuilt:${child}`);
        const childTriggers = await db.query(
          "SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name=?",
          [child]
        );
        if (childTriggers.rows.length)
          throw new Error(`local_owner_migration_trigger_requires_review:${child}`);
        for (const candidate of allTables) {
          for (const fk of (
            await db.query(`PRAGMA foreign_key_list(${identifier(String(candidate.name))})`)
          ).rows) {
            if (fk.table === child)
              throw new Error(`local_owner_migration_child_not_leaf:${child}`);
          }
        }
        const backup = identifier(`host_owner_backup_${child}`);
        const childTable = identifier(child);
        statements.push({ sql: `CREATE TABLE ${backup} AS SELECT * FROM ${childTable}` });
        restoredChildren.push(
          { sql: `DELETE FROM ${childTable}` },
          { sql: `INSERT INTO ${childTable} SELECT * FROM ${backup}` },
          {
            sql: `SELECT 1 WHERE (SELECT count(*) FROM ${childTable})=(SELECT count(*) FROM ${backup})`,
            expectRows: 1
          }
        );
      }
      const foundChildren = new Set<string>();
      for (const candidate of allTables) {
        const child = String(candidate.name);
        if (!/^[a-z][a-z0-9_]*$/.test(child)) continue;
        for (const fk of (await db.query(`PRAGMA foreign_key_list(${identifier(child)})`)).rows) {
          if (
            fk.table === entry.table &&
            !['NO ACTION', 'RESTRICT'].includes(String(fk.on_delete))
          ) {
            if (!children.has(child))
              throw new Error(`local_owner_migration_cascading_child:${child}`);
            foundChildren.add(child);
          }
        }
      }
      if ([...children].some((child) => !foundChildren.has(child)))
        throw new Error('local_owner_migration_child_declaration_invalid');
      const rewritten = renameColumns(schema).replace(
        /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[a-zA-Z0-9_]+)/i,
        `CREATE TABLE ${temporary}`
      );
      const destinationColumns = columns
        .map((column) => identifier(column === entry.legacyColumn ? entry.ownerColumn : column))
        .join(',');
      const sourceColumns = columns
        .map((column) =>
          column === entry.legacyColumn
            ? `(SELECT m.owner_id FROM host_owner_legacy_accounts m WHERE m.account_id=source.${legacyColumn})`
            : `source.${identifier(column)}`
        )
        .join(',');
      const externalTriggers = await db.query(
        "SELECT name, sql FROM sqlite_master WHERE type='trigger' AND tbl_name<>? AND sql IS NOT NULL AND instr(sql, ?)>0 ORDER BY name",
        [entry.table, entry.table]
      );
      for (const trigger of externalTriggers.rows) {
        const name = String(trigger.name);
        const sql = String(trigger.sql ?? '');
        if (!sql || parkedTriggerNames.has(name)) continue;
        identifier(name);
        if (new RegExp(`\\b${entry.legacyColumn}\\b`).test(sql))
          throw new Error(`local_owner_migration_trigger_requires_review:${name}`);
        parkedTriggerNames.add(name);
        statements.push({ sql: `DROP TRIGGER ${identifier(name)}` });
        parkedTriggers.push({ sql });
      }
      statements.push(
        {
          sql: `SELECT 1 FROM ${table} source WHERE NOT EXISTS(SELECT 1 FROM host_owner_legacy_accounts m WHERE m.account_id=source.${legacyColumn} AND m.owner_id=?) LIMIT 1`,
          params: [ownerId],
          expectRows: 0
        },
        { sql: rewritten },
        {
          sql: `INSERT INTO ${temporary}(${destinationColumns}) SELECT ${sourceColumns} FROM ${table} source`
        },
        {
          sql: `SELECT 1 WHERE (SELECT count(*) FROM ${temporary})=(SELECT count(*) FROM ${table})`,
          expectRows: 1
        },
        { sql: `DROP TABLE ${table}` },
        { sql: `ALTER TABLE ${temporary} RENAME TO ${table}` },
        ...restoredChildren
      );
      for (const object of (
        await db.query(
          "SELECT type,sql FROM sqlite_master WHERE tbl_name=? AND type IN ('index','trigger') AND sql IS NOT NULL ORDER BY type,name",
          [entry.table]
        )
      ).rows) {
        // Audit triggers must be reviewed by the domain; do not silently rewrite
        // actor_kind/account semantics inside arbitrary trigger bodies.
        if (object.type === 'trigger')
          throw new Error(`local_owner_migration_trigger_requires_review:${entry.table}`);
        indexesAndTriggers.push({ sql: renameColumns(String(object.sql)) });
      }
    }
    statements.push(
      ...indexesAndTriggers,
      ...parkedTriggers,
      { sql: 'SELECT * FROM pragma_foreign_key_check', expectRows: 0 },
      { sql: 'PRAGMA defer_foreign_keys=OFF' }
    );
    const evidence = JSON.stringify({ statements, tables } satisfies MigrationEvidence);
    await db.migrate(`local-owner-${domain}`, 1, [
      ...statements,
      finish(ownerId, evidence, new Date().toISOString())
    ]);
  });
}
