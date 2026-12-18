import type { Pool } from 'pg'
import type { AdminReport } from '../../src/cabinet/admin-report'

const windowStart = "(date_trunc('day',now() AT TIME ZONE 'Europe/Moscow') - ($1::int-1)*interval '1 day') AT TIME ZONE 'Europe/Moscow'"
export async function overview(pool: Pool, days: number): Promise<Omit<AdminReport, 'enabled'>> {
  const { rows: [totals] } = await pool.query<{registrations:number;projects:number;live:number;bytes:number}>(`
    SELECT coalesce(sum(registrations),0)::int registrations, coalesce(sum(projects),0)::int projects,
      (SELECT count(*)::int FROM cabinet_projects WHERE deleted_at IS NULL) AS live,
      (SELECT coalesce(sum(i.bytes),0)::float8 FROM cabinet_assets a
       JOIN cabinet_upload_intents i ON i.id=a.id AND i.owner_id=a.owner_id WHERE a.state='ready') AS bytes
    FROM analytics_daily WHERE day >= (now() AT TIME ZONE 'Europe/Moscow')::date - ($1::int-1)`, [days])
  const { rows } = await pool.query<{kind:string; users:number; hits:number}>(`
    SELECT kind, count(distinct visitor)::int users, count(*)::int hits
    FROM analytics_events WHERE occurred >= ${windowStart} GROUP BY kind`, [days])
  const { rows: [activity] } = await pool.query<{visitors:number;active:number;interest:number;returns:number}>(`
    WITH period AS (SELECT * FROM analytics_events WHERE occurred >= ${windowStart})
    SELECT count(distinct visitor)::int visitors,
      count(distinct actor) FILTER (WHERE kind IN ('open','editor','export','accepted'))::int active,
      count(distinct visitor) FILTER (WHERE kind='pro' AND EXISTS
        (SELECT FROM period p WHERE p.visitor=e.visitor AND p.kind='pricing' AND p.occurred<=e.occurred))::int interest,
      count(distinct series) FILTER (WHERE kind='open' AND EXISTS
        (SELECT FROM analytics_events p WHERE p.series=e.series AND p.kind='open'
         AND p.occurred<=e.occurred-interval '30 minutes'))::int returns
    FROM period e`, [days])
  const { rows: [funnel] } = await pool.query<{home:number;catalog:number;chosen:number;imports:number}>(`
    WITH period AS (SELECT visitor,occurred,kind FROM analytics_events WHERE occurred>=${windowStart}),
    home AS (SELECT visitor,min(occurred) entered FROM period WHERE kind='home' GROUP BY visitor),
    catalog AS (SELECT visitor,min(occurred) entered FROM period JOIN home USING(visitor)
      WHERE kind='catalog' AND occurred>=entered GROUP BY visitor),
    chosen AS (SELECT visitor,min(occurred) entered FROM period JOIN catalog USING(visitor)
      WHERE kind='template' AND occurred>=entered GROUP BY visitor)
    SELECT (SELECT count(*)::int FROM home) home, (SELECT count(*)::int FROM catalog) catalog,
      (SELECT count(*)::int FROM chosen) chosen, count(distinct visitor)::int imports
      FROM period JOIN chosen USING(visitor) WHERE kind='import' AND occurred>=entered`,[days])
  const { rows: [series] } = await pool.query<{started:number; created:number; downloaded:number; seconds:number|null;
    median:number|null; edited:number; previewed:number; ready:number; templates:Record<string,number>|null}>(`
    WITH first_import AS (
      SELECT DISTINCT ON (series) series,visitor,occurred FROM analytics_events
      WHERE kind='import' ORDER BY series,occurred
    ), accepted AS (
      SELECT DISTINCT ON (series) series,template,occurred FROM analytics_events
      WHERE kind='accepted' ORDER BY series,occurred
    ), work AS (
      SELECT a.series,a.template,a.occurred,
        min(e.occurred) FILTER (WHERE e.kind='ready') - a.occurred AS duration,
        bool_or(e.kind='download') downloaded, bool_or(e.kind='editor') edited, bool_or(e.kind='preview') previewed
      FROM accepted a LEFT JOIN analytics_events e ON e.series=a.series AND e.occurred>=a.occurred
        AND e.occurred<a.occurred+interval '7 days'
      WHERE a.occurred>=${windowStart} GROUP BY a.series,a.template,a.occurred
    )
    SELECT (SELECT count(distinct visitor)::int FROM first_import WHERE occurred>=${windowStart}) started,
      count(*)::int created, count(*) FILTER(WHERE downloaded)::int downloaded,
      count(*) FILTER(WHERE edited)::int edited, count(*) FILTER(WHERE previewed)::int previewed,
      count(duration)::int ready, extract(epoch FROM avg(duration))::float8 seconds,
      extract(epoch FROM percentile_cont(0.5) WITHIN GROUP (ORDER BY duration))::float8 median,
      (SELECT json_object_agg(template,n) FROM (SELECT template,count(*) n FROM work GROUP BY template) t) templates
    FROM work`, [days])
  return { days, funnel, ...totals, ...activity, ...series, events: Object.fromEntries(rows.map(row => [row.kind, row])) }
}
