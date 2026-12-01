import { dayRange, vietnamDate } from './orders.js';
import { registerAnalytics } from './analytics.js';

// One statement gives a consistent, indexed aggregate across all three cohorts.
// Session prices are charges only: there is no Session collection ledger.
export function registerFinance(app, pool, auth) {
  registerAnalytics(app,pool,auth);
  app.get('/api/admin/finance', auth.middleware('admin'), async (request, response) => {
    const date = request.query.date || vietnamDate(), {start,end} = dayRange(date), now = Date.now();
    const [rows] = await pool.execute(`
      SELECT 'sessions' AS kind, COUNT(*) AS count,
        COALESCE(SUM(price_vnd),0) AS recordedVnd, NULL AS confirmedVnd, NULL AS uncollectedVnd,
        0 AS pendingCount, 0 AS pendingVnd, 0 AS workCount,
        0 AS demoConfirmedVnd, 0 AS cancelledPaidVnd,
        COALESCE(SUM(price_vnd IS NULL),0) AS unknownCount
      FROM sessions WHERE started_at>=? AND started_at<?
      UNION ALL
      SELECT 'renewals', COUNT(*),
        COALESCE(SUM(CASE WHEN status='confirmed' OR (status='pending' AND expires_at>?) THEN amount_vnd ELSE 0 END),0),
        COALESCE(SUM(CASE WHEN status='confirmed' THEN amount_vnd ELSE 0 END),0),
        COALESCE(SUM(CASE WHEN status='pending' AND expires_at>? THEN amount_vnd ELSE 0 END),0),
        COALESCE(SUM(status='pending' AND expires_at>?),0),
        COALESCE(SUM(CASE WHEN status='pending' AND expires_at>? THEN amount_vnd ELSE 0 END),0),
        COALESCE(SUM(status='pending' AND expires_at>?),0),
        COALESCE(SUM(CASE WHEN status='confirmed' AND payment_mode='demo' THEN amount_vnd ELSE 0 END),0),
        0, COALESCE(SUM(payment_method IS NULL),0)
      FROM session_extensions WHERE created_at>=? AND created_at<?
      UNION ALL
      SELECT 'food', COUNT(*),
        COALESCE(SUM(CASE WHEN status<>'cancelled' THEN total_vnd ELSE 0 END),0),
        COALESCE(SUM(CASE WHEN payment_status='paid' THEN total_vnd ELSE 0 END),0),
        COALESCE(SUM(CASE WHEN status<>'cancelled' AND payment_status<>'paid' THEN total_vnd ELSE 0 END),0),
        COALESCE(SUM(status<>'cancelled' AND payment_status='pending_confirmation'),0),
        COALESCE(SUM(CASE WHEN status<>'cancelled' AND payment_status='pending_confirmation' THEN total_vnd ELSE 0 END),0),
        COALESCE(SUM(status='pending'),0),
        COALESCE(SUM(CASE WHEN payment_status='paid' AND payment_mode='demo' THEN total_vnd ELSE 0 END),0),
        COALESCE(SUM(CASE WHEN status='cancelled' AND payment_status='paid' THEN total_vnd ELSE 0 END),0),
        COALESCE(SUM(payment_method IS NULL),0)
      FROM orders WHERE created_at>=? AND created_at<?`,
      [start,end,now,now,now,now,now,start,end,start,end]);
    const cohorts = Object.fromEntries(rows.map(({kind,...row}) => [kind,Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value===null?null:Number(value)]))]));
    response.json({date,timeZone:'Asia/Ho_Chi_Minh',scope:'created_on_date',sessionCollectionSupported:false,bankVerification:'manual_only',...cohorts});
  });
}
