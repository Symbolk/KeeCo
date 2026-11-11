import type { Pool } from 'pg';
import type { LoginEventReader, LoginEventFilter } from './login-event-reader.js';
export class PgLoginEventReader implements LoginEventReader {
  constructor(private readonly pool: Pool) {}
  async loginEvents(tenantId: string, filter: LoginEventFilter) {
    const params: unknown[] = [tenantId],
      where = ['tenant_id=$1'];
    const add = (expression: string, value: unknown) => {
      params.push(value);
      where.push(expression.replace('?', `$${params.length}`));
    };
    for (const key of ['method', 'outcome', 'surface', 'user_id'] as const)
      if (filter[key] !== undefined) add(key + '=?', filter[key]);
    if (filter.search !== undefined) add('position(lower(?) in lower(email)) > 0', filter.search);
    if (filter.from) add('created_at>=?::timestamptz', filter.from);
    if (filter.to) add('created_at<=?::timestamptz', filter.to);
    const sort = ['created_at', 'email', 'method', 'outcome'].includes(filter.sort)
        ? filter.sort
        : 'created_at',
      order = filter.order === 'ASC' ? 'ASC' : 'DESC';
    const result = await this.pool.query(
      `WITH filtered AS MATERIALIZED(SELECT * FROM login_events WHERE ${where.join(' AND ')}),page AS(SELECT * FROM filtered ORDER BY ${sort} ${order},id ${order} LIMIT $${params.length + 1} OFFSET $${params.length + 2}) SELECT (SELECT count(*)::int FROM filtered) AS total,coalesce((SELECT jsonb_agg(page) FROM page),'[]'::jsonb) AS data`,
      [...params, filter.pageSize, (filter.page - 1) * filter.pageSize]
    );
    return result.rows[0];
  }
}
